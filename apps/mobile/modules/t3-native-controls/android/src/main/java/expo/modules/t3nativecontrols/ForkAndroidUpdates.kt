package expo.modules.t3nativecontrols

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

private const val FORK_PACKAGE = "io.github.t3workbench.preview"
private const val MAX_MANIFEST_BYTES = 4096
private const val CONFIRMATION_TIMEOUT_MS = 30 * 60 * 1000L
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

internal data class ForkUpdateProgressEvent(
  val phase: String,
  val receivedBytes: Long,
  val totalBytes: Long,
  val version: Int,
) {
  fun toMap(): Map<String, Any> = mapOf(
    "phase" to phase,
    "receivedBytes" to receivedBytes.toDouble(),
    "totalBytes" to totalBytes.toDouble(),
    "version" to version,
  )
}

/** Downloads updates for the private fork and hands verified APKs to Android. */
internal class ForkAndroidUpdates {
  private val installing = AtomicBoolean(false)
  private val mainHandler = Handler(Looper.getMainLooper())
  @Volatile private var activeProgress: ForkUpdateProgressEvent? = null
  @Volatile private var pendingConfirmation: PendingConfirmation? = null

  private data class PendingConfirmation(
    val intent: Intent,
    val version: Int,
    val totalBytes: Long,
    val autoLaunchOnResume: AtomicBoolean,
    val result: CompletableDeferred<Int>,
    val onProgress: (ForkUpdateProgressEvent) -> Unit,
  )

  fun currentStateMap(): Map<String, Any>? = activeProgress?.toMap()

  fun resumePendingInstall(activity: Activity?): Boolean {
    val pending = pendingConfirmation ?: return false
    val target = activity?.takeIf { !it.isFinishing && !it.isDestroyed } ?: return false
    pending.autoLaunchOnResume.set(false)
    ForkUpdateForegroundService.cancelReadyNotification(target.applicationContext)
    return try {
      target.startActivity(pending.intent)
      emitProgress(
        ForkUpdateProgressEvent("installing", pending.totalBytes, pending.totalBytes, pending.version),
        pending.onProgress,
      )
      true
    } catch (_: ActivityNotFoundException) {
      pending.result.complete(PackageInstaller.STATUS_FAILURE)
      false
    } catch (_: RuntimeException) {
      pending.autoLaunchOnResume.set(true)
      ForkUpdateForegroundService.showReadyNotification(target.applicationContext, pending.version)
      false
    }
  }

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
    onProgress: (ForkUpdateProgressEvent) -> Unit,
  ): String = withContext(Dispatchers.IO) {
    val appContext = context.applicationContext
    require(canInstall(appContext))
    require(request.version > installedVersion(appContext) && request.apkBytes in 1..MAX_FORK_APK_BYTES)
    require(SHA256.matches(request.apkSha256))
    check(installing.compareAndSet(false, true)) { "An update is already in progress." }

    val cacheDir = File(appContext.cacheDir, "fork-updates")
    val apkFile = File(cacheDir, "${request.apkSha256}.apk")
    val totalTransferBytes = request.download.bytes.toLong()

    try {
      ForkUpdateForegroundService.start(
        appContext,
        "Updating Harnessy",
        "Downloading Build ${request.version}…",
      )
      emitProgress(
        ForkUpdateProgressEvent("downloading", 0L, totalTransferBytes, request.version),
        onProgress,
      )
      materializeApk(appContext, cacheDir, apkFile, request, onProgress)
      try {
        verifyArchive(appContext, apkFile, request.version)
      } catch (error: Throwable) {
        apkFile.delete()
        throw error
      }
      ForkUpdateForegroundService.updateProgress(
        appContext,
        "Updating Harnessy",
        "Staging Build ${request.version}…",
        totalTransferBytes,
        totalTransferBytes,
        indeterminate = true,
      )
      emitProgress(
        ForkUpdateProgressEvent("installing", totalTransferBytes, totalTransferBytes, request.version),
        onProgress,
      )
      val outcome = installPackage(appContext, activity, apkFile, request.version, totalTransferBytes, onProgress)
      if (outcome == "installed") {
        apkFile.delete()
      }
      outcome
    } finally {
      pendingConfirmation = null
      activeProgress = null
      ForkUpdateForegroundService.cancelReadyNotification(appContext)
      ForkUpdateForegroundService.stop(appContext)
      installing.set(false)
    }
  }

  private fun emitProgress(
    event: ForkUpdateProgressEvent,
    onProgress: (ForkUpdateProgressEvent) -> Unit,
  ) {
    activeProgress = event
    onProgress(event)
  }

  private fun materializeApk(
    context: Context,
    cacheDir: File,
    apkFile: File,
    request: ForkUpdateRequest,
    onProgress: (ForkUpdateProgressEvent) -> Unit,
  ) {
    val deltaBase = request.baseSha256
    val transfer = request.download
    val keepNames = buildSet {
      add(apkFile.name)
      add("${transfer.sha256}.part")
      if (deltaBase != null) add("${transfer.sha256}.hyd")
    }
    ForkUpdateTransfer.pruneCache(cacheDir, keepNames)

    if (ForkUpdateTransfer.hasVerifiedFile(apkFile, request.apkBytes, request.apkSha256)) {
      emitProgress(
        ForkUpdateProgressEvent("preparing", transfer.bytes.toLong(), transfer.bytes.toLong(), request.version),
        onProgress,
      )
      return
    }

    val reportDownload: (Long, Long) -> Unit = { received, total ->
      val percent = if (total > 0L) ((received * 100L) / total).toInt().coerceIn(0, 100) else 0
      ForkUpdateForegroundService.updateProgress(
        context,
        "Updating Harnessy",
        "Downloading Build ${request.version} ($percent%)",
        received,
        total,
        indeterminate = false,
      )
      emitProgress(ForkUpdateProgressEvent("downloading", received, total, request.version), onProgress)
    }

    if (deltaBase == null) {
      require(transfer.bytes == request.apkBytes && transfer.sha256 == request.apkSha256)
      ForkUpdateTransfer.downloadToVerifiedFile(cacheDir, apkFile, transfer, reportDownload)
      return
    }

    require(SHA256.matches(deltaBase) && transfer.bytes in 1 until request.apkBytes)
    val installed = installedApk(context) ?: error("The installed APK cannot be used for a delta.")
    check(ForkApkDelta.digest(installed) == deltaBase) { "The delta base no longer matches the installed APK." }
    val patchFile = File(cacheDir, "${transfer.sha256}.hyd")
    ForkUpdateTransfer.downloadToVerifiedFile(cacheDir, patchFile, transfer, reportDownload)

    ForkUpdateForegroundService.updateProgress(
      context,
      "Updating Harnessy",
      "Preparing Build ${request.version}…",
      transfer.bytes.toLong(),
      transfer.bytes.toLong(),
      indeterminate = true,
    )
    emitProgress(
      ForkUpdateProgressEvent("preparing", transfer.bytes.toLong(), transfer.bytes.toLong(), request.version),
      onProgress,
    )
    val tempRebuilt = File(cacheDir, "${request.apkSha256}.rebuilding")
    try {
      val rebuiltSha256 = ForkApkDelta.apply(installed, patchFile, tempRebuilt, request.apkBytes)
      check(rebuiltSha256 == request.apkSha256) { "The reconstructed APK failed verification." }
      ForkUpdateTransfer.replaceAtomically(tempRebuilt, apkFile)
      patchFile.delete()
    } finally {
      if (tempRebuilt.exists()) tempRebuilt.delete()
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

  private fun isDeviceInteractiveAndUnlocked(context: Context): Boolean {
    val power = context.getSystemService(PowerManager::class.java)
    if (power != null && !power.isInteractive) return false
    val keyguard = context.getSystemService(KeyguardManager::class.java)
    if (keyguard != null && keyguard.isKeyguardLocked) return false
    return true
  }

  private fun isActivityInteractiveAndResumed(context: Context, activity: Activity?): Boolean {
    if (activity == null || activity.isFinishing || activity.isDestroyed) return false
    if (!isDeviceInteractiveAndUnlocked(context)) return false
    val lifecycleOwner = activity as? LifecycleOwner
    return if (lifecycleOwner != null) {
      lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
    } else {
      activity.hasWindowFocus()
    }
  }

  private fun deferConfirmation(
    context: Context,
    confirmation: Intent,
    version: Int,
    totalBytes: Long,
    result: CompletableDeferred<Int>,
    onProgress: (ForkUpdateProgressEvent) -> Unit,
  ) {
    pendingConfirmation = PendingConfirmation(
      intent = confirmation,
      version = version,
      totalBytes = totalBytes,
      autoLaunchOnResume = AtomicBoolean(true),
      result = result,
      onProgress = onProgress,
    )
    ForkUpdateForegroundService.stop(context)
    ForkUpdateForegroundService.showReadyNotification(context, version)
    emitProgress(ForkUpdateProgressEvent("ready", totalBytes, totalBytes, version), onProgress)
  }

  private fun tryAutoLaunchPendingConfirmation(
    context: Context,
    candidateActivity: Activity?,
    requireLifecycleResumed: Boolean,
  ) {
    val pending = pendingConfirmation ?: return
    if (!pending.autoLaunchOnResume.get()) return
    val target = candidateActivity?.takeIf { !it.isFinishing && !it.isDestroyed } ?: return
    if (!isDeviceInteractiveAndUnlocked(context)) return
    if (requireLifecycleResumed && !isActivityInteractiveAndResumed(context, target)) return
    if (!pending.autoLaunchOnResume.compareAndSet(true, false)) return

    ForkUpdateForegroundService.cancelReadyNotification(context)
    try {
      target.startActivity(pending.intent)
      emitProgress(
        ForkUpdateProgressEvent("installing", pending.totalBytes, pending.totalBytes, pending.version),
        pending.onProgress,
      )
    } catch (_: ActivityNotFoundException) {
      pending.result.complete(PackageInstaller.STATUS_FAILURE)
    } catch (_: RuntimeException) {
      pending.autoLaunchOnResume.set(true)
      ForkUpdateForegroundService.showReadyNotification(context, pending.version)
    }
  }

  private suspend fun installPackage(
    context: Context,
    activity: () -> Activity?,
    apk: File,
    version: Int,
    totalBytes: Long,
    onProgress: (ForkUpdateProgressEvent) -> Unit,
  ): String {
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
      override fun onReceive(receiverContext: Context, intent: Intent) {
        if (intent.action != action || intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != id) return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
          val confirmation = if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
          } else {
            intent.getParcelableExtra(Intent.EXTRA_INTENT)
          }
          if (confirmation == null) {
            result.complete(PackageInstaller.STATUS_FAILURE_ABORTED)
            return
          }
          mainHandler.post {
            val foreground = activity()
            if (isActivityInteractiveAndResumed(context, foreground) && foreground != null) {
              ForkUpdateForegroundService.stop(context)
              pendingConfirmation = PendingConfirmation(
                intent = confirmation,
                version = version,
                totalBytes = totalBytes,
                autoLaunchOnResume = AtomicBoolean(false),
                result = result,
                onProgress = onProgress,
              )
              try {
                foreground.startActivity(confirmation)
                emitProgress(
                  ForkUpdateProgressEvent("installing", totalBytes, totalBytes, version),
                  onProgress,
                )
              } catch (_: ActivityNotFoundException) {
                result.complete(PackageInstaller.STATUS_FAILURE)
              } catch (_: RuntimeException) {
                deferConfirmation(context, confirmation, version, totalBytes, result, onProgress)
              }
            } else {
              deferConfirmation(context, confirmation, version, totalBytes, result, onProgress)
            }
          }
        } else {
          result.complete(status)
        }
      }
    }

    val unlockReceiver = object : BroadcastReceiver() {
      override fun onReceive(receiverContext: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_USER_PRESENT) return
        mainHandler.post {
          tryAutoLaunchPendingConfirmation(context, activity(), requireLifecycleResumed = true)
        }
      }
    }

    val lifecycleCallbacks = object : Application.ActivityLifecycleCallbacks {
      override fun onActivityResumed(resumedActivity: Activity) {
        if (resumedActivity.packageName != FORK_PACKAGE) return
        mainHandler.post {
          tryAutoLaunchPendingConfirmation(context, resumedActivity, requireLifecycleResumed = false)
        }
      }

      override fun onActivityCreated(a: Activity, s: Bundle?) = Unit
      override fun onActivityStarted(a: Activity) = Unit
      override fun onActivityPaused(a: Activity) = Unit
      override fun onActivityStopped(a: Activity) = Unit
      override fun onActivitySaveInstanceState(a: Activity, outState: Bundle) = Unit
      override fun onActivityDestroyed(a: Activity) = Unit
    }

    val application = context.applicationContext as? Application
    var registered = false
    var unlockRegistered = false
    var callbacksRegistered = false
    var committed = false
    try {
      ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
      registered = true
      ContextCompat.registerReceiver(
        context,
        unlockReceiver,
        IntentFilter(Intent.ACTION_USER_PRESENT),
        ContextCompat.RECEIVER_NOT_EXPORTED,
      )
      unlockRegistered = true
      if (application != null) {
        application.registerActivityLifecycleCallbacks(lifecycleCallbacks)
        callbacksRegistered = true
      }

      installer.openSession(id).use { session ->
        session.openWrite("base.apk", 0, apk.length()).use { output ->
          apk.inputStream().use { input -> input.copyTo(output) }
          session.fsync(output)
        }
        session.commit(pending.intentSender)
      }
      val status = withTimeout(CONFIRMATION_TIMEOUT_MS) { result.await() }
      committed = status == PackageInstaller.STATUS_SUCCESS
      return when (status) {
        PackageInstaller.STATUS_SUCCESS -> "installed"
        PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
        else -> error("Android could not install the update.")
      }
    } finally {
      if (callbacksRegistered) application?.unregisterActivityLifecycleCallbacks(lifecycleCallbacks)
      if (unlockRegistered) runCatching { context.unregisterReceiver(unlockReceiver) }
      if (registered) runCatching { context.unregisterReceiver(receiver) }
      pending.cancel()
      if (!committed) runCatching { installer.abandonSession(id) }
    }
  }
}
