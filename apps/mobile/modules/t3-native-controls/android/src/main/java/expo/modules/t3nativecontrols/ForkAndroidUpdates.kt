package expo.modules.t3nativecontrols

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

private const val FORK_PACKAGE = "io.github.t3workbench.preview"
private const val MAX_MANIFEST_BYTES = 4096
private val SHA256 = Regex("[a-f0-9]{64}")

internal data class ForkUpdateDownload(
  val url: String,
  val headers: Map<String, String>,
  val bytes: Int,
  val sha256: String,
)

internal data class ForkUpdateRequest(
  val download: ForkUpdateDownload,
  val version: Int,
  val apkBytes: Int,
  val apkSha256: String,
  val baseSha256: String? = null,
)

/** Downloads updates for the private fork and hands verified APKs to Android. */
internal class ForkAndroidUpdates {
  private val installing = AtomicBoolean(false)

  fun abi(context: Context): String? {
    if (context.packageName != FORK_PACKAGE) return null
    return when (File(context.applicationInfo.nativeLibraryDir).name) {
      "arm64" -> "arm64-v8a"
      "x86_64" -> "x86_64"
      else -> null
    }
  }

  fun canInstall(context: Context): Boolean {
    require(context.packageName == FORK_PACKAGE)
    return Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()
  }

  fun openInstallSettings(activity: Activity) {
    require(activity.packageName == FORK_PACKAGE)
    if (Build.VERSION.SDK_INT >= 26) {
      activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
    }
  }

  suspend fun baseSha256(context: Context): String? = withContext(Dispatchers.IO) {
    require(context.packageName == FORK_PACKAGE)
    installedApk(context)?.let(ForkApkDelta::digest)
  }

  private fun installedApk(context: Context): File? {
    val app = context.applicationInfo
    if (!app.splitSourceDirs.isNullOrEmpty()) return null
    return File(app.sourceDir).takeIf { it.isFile && it.length() in 1L..MAX_FORK_APK_BYTES.toLong() }
  }

  suspend fun check(context: Context, url: String, headers: Map<String, String>): String? = withContext(Dispatchers.IO) {
    require(context.packageName == FORK_PACKAGE)
    get(url, headers) { response ->
      when (response.responseCode) {
        204 -> null
        200 -> {
          require(response.contentType?.substringBefore(';') == "application/json")
          response.inputStream.use { input ->
            val bytes = ByteArray(MAX_MANIFEST_BYTES + 1)
            var size = 0
            while (size < bytes.size) {
              val count = input.read(bytes, size, bytes.size - size)
              if (count < 0) break
              size += count
            }
            require(size in 1..MAX_MANIFEST_BYTES)
            String(bytes, 0, size, Charsets.UTF_8)
          }
        }
        else -> error("The update server is unavailable.")
      }
    }
  }

  suspend fun install(
    context: Context,
    activity: () -> Activity?,
    request: ForkUpdateRequest,
    onInstalling: () -> Unit,
  ): String = withContext(Dispatchers.IO) {
    require(canInstall(context))
    require(request.version > installedVersion(context) && request.apkBytes in 1..MAX_FORK_APK_BYTES)
    require(SHA256.matches(request.apkSha256))
    check(installing.compareAndSet(false, true)) { "An update is already in progress." }
    var file: File? = null
    try {
      val apk = File.createTempFile("harnessy-update-", ".apk", context.cacheDir)
      file = apk
      materializeApk(context, apk, request)
      verifyArchive(context, apk, request.version)
      onInstalling()
      installPackage(context, activity, apk)
    } finally {
      file?.delete()
      installing.set(false)
    }
  }

  private fun materializeApk(context: Context, apk: File, request: ForkUpdateRequest) {
    val deltaBase = request.baseSha256
    val transfer = request.download
    if (deltaBase == null) {
      require(transfer.bytes == request.apkBytes && transfer.sha256 == request.apkSha256)
      download(apk, transfer)
      return
    }
    require(SHA256.matches(deltaBase) && transfer.bytes in 1 until request.apkBytes)
    val installed = installedApk(context) ?: error("The installed APK cannot be used for a delta.")
    check(ForkApkDelta.digest(installed) == deltaBase) { "The delta base no longer matches the installed APK." }
    val patch = File.createTempFile("harnessy-update-", ".hyd", context.cacheDir)
    try {
      download(patch, transfer)
      val rebuiltSha256 = ForkApkDelta.apply(installed, patch, apk, request.apkBytes)
      check(rebuiltSha256 == request.apkSha256) { "The reconstructed APK failed verification." }
    } finally {
      patch.delete()
    }
  }

  private fun <T> get(url: String, headers: Map<String, String>, read: (HttpURLConnection) -> T): T {
    val uri = URI(url)
    require(uri.scheme in listOf("http", "https") && uri.host != null && uri.userInfo == null && uri.fragment == null)
    val request = uri.toURL().openConnection() as HttpURLConnection
    try {
      request.requestMethod = "GET"
      request.instanceFollowRedirects = false
      request.connectTimeout = 10_000
      request.readTimeout = 25_000
      request.setRequestProperty("Accept-Encoding", "identity")
      for ((name, value) in headers) request.setRequestProperty(name, value)
      return read(request)
    } finally {
      request.disconnect()
    }
  }

  private fun download(file: File, transfer: ForkUpdateDownload) {
    val bytes = transfer.bytes
    require(bytes in 1..MAX_FORK_APK_BYTES && SHA256.matches(transfer.sha256))
    get(transfer.url, transfer.headers) { request ->
      check(request.responseCode == 200) { "The update download is unavailable." }
      val size = request.getHeaderField("Content-Length")?.toLongOrNull()
      check(size == null || size == bytes.toLong()) { "The update size changed." }
      val digest = MessageDigest.getInstance("SHA-256")
      var total = 0
      request.inputStream.use { input ->
        file.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            check(total <= bytes) { "The update is larger than expected." }
            digest.update(buffer, 0, count)
            output.write(buffer, 0, count)
          }
        }
      }
      check(total == bytes && digest.digest().forkHex() == transfer.sha256) {
        "The downloaded update failed verification."
      }
    }
  }

  @Suppress("DEPRECATION")
  private val signingFlags: Int
    get() = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

  @Suppress("DEPRECATION")
  private fun installedVersion(context: Context) =
    versionCode(context.packageManager.getPackageInfo(FORK_PACKAGE, 0))

  @Suppress("DEPRECATION")
  private fun versionCode(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

  @Suppress("DEPRECATION")
  private fun signers(info: PackageInfo): Set<android.content.pm.Signature> {
    val signatures = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
    return signatures?.toSet().orEmpty()
  }

  @Suppress("DEPRECATION")
  private fun verifyArchive(context: Context, apk: File, version: Int) {
    val installed = context.packageManager.getPackageInfo(FORK_PACKAGE, signingFlags)
    val candidate = context.packageManager.getPackageArchiveInfo(apk.path, signingFlags)
      ?: error("The update is not a valid APK.")
    val expectedSigners = signers(installed)
    check(
      candidate.packageName == FORK_PACKAGE &&
        versionCode(candidate) == version.toLong() &&
        versionCode(candidate) > versionCode(installed) &&
        expectedSigners.isNotEmpty() &&
        signers(candidate) == expectedSigners,
    ) { "The update does not match the installed Harnessy fork." }
  }

  private suspend fun installPackage(context: Context, activity: () -> Activity?, apk: File): String {
    val installer = context.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      setAppPackageName(FORK_PACKAGE)
      setSize(apk.length())
    }
    val id = installer.createSession(params)
    val action = "${context.packageName}.FORK_UPDATE.${UUID.randomUUID()}"
    val result = CompletableDeferred<Int>()
    val pending = PendingIntent.getBroadcast(
      context,
      id,
      Intent(action).setPackage(context.packageName),
      PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0,
    )
    val receiver = object : BroadcastReceiver() {
      @Suppress("DEPRECATION")
      override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != action || intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != id) return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
          val confirmation = if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
          } else intent.getParcelableExtra(Intent.EXTRA_INTENT)
          val foreground = activity()
          if (confirmation == null || foreground == null || foreground.isFinishing) {
            result.complete(PackageInstaller.STATUS_FAILURE_ABORTED)
          } else {
            try {
              foreground.startActivity(confirmation)
            } catch (_: android.content.ActivityNotFoundException) {
              result.complete(PackageInstaller.STATUS_FAILURE)
            }
          }
        } else result.complete(status)
      }
    }
    var registered = false
    var committed = false
    try {
      ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
      registered = true
      installer.openSession(id).use { session ->
        session.openWrite("base.apk", 0, apk.length()).use { output ->
          apk.inputStream().use { input -> input.copyTo(output) }
          session.fsync(output)
        }
        // Android owns the staged bytes and can terminate this process during commit.
        apk.delete()
        session.commit(pending.intentSender)
      }
      val status = withTimeout(5 * 60 * 1000L) { result.await() }
      committed = status == PackageInstaller.STATUS_SUCCESS
      return when (status) {
        PackageInstaller.STATUS_SUCCESS -> "installed"
        PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
        else -> error("Android could not install the update.")
      }
    } finally {
      if (registered) context.unregisterReceiver(receiver)
      pending.cancel()
      if (!committed) runCatching { installer.abandonSession(id) }
    }
  }
}
