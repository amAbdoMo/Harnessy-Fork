package expo.modules.t3nativecontrols

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI

private val TRANSFER_SHA256 = Regex("[a-f0-9]{64}")
private const val CONNECT_TIMEOUT_MS = 15_000
private const val READ_TIMEOUT_MS = 45_000
private const val PROGRESS_STEP_BYTES = 256 * 1024L

internal class ForkUpdateTransferInterruptedException(
  message: String,
  cause: Throwable? = null,
) : IOException(message, cause)

/** Resumable, SHA-256-verified HTTP downloader with a deterministic cache directory. */
internal object ForkUpdateTransfer {
  fun pruneCache(cacheDir: File, keepNames: Set<String>) {
    if (!cacheDir.isDirectory) return
    cacheDir.listFiles()?.forEach { child ->
      if (child.isFile && child.name !in keepNames) {
        child.delete()
      }
    }
  }

  fun hasVerifiedFile(file: File, expectedBytes: Int, expectedSha256: String): Boolean {
    if (!file.isFile || file.length() != expectedBytes.toLong()) return false
    return runCatching { ForkApkDelta.digest(file) == expectedSha256 }.getOrDefault(false)
  }

  fun replaceAtomically(source: File, target: File) {
    if (target.exists()) target.delete()
    if (source.renameTo(target)) return
    source.inputStream().use { input ->
      target.outputStream().use { output -> input.copyTo(output) }
    }
    source.delete()
  }

  fun downloadToVerifiedFile(
    cacheDir: File,
    finalFile: File,
    transfer: ForkUpdateDownload,
    onProgress: (receivedBytes: Long, totalBytes: Long) -> Unit = { _, _ -> },
  ) {
    val expectedBytes = transfer.bytes
    require(expectedBytes in 1..MAX_FORK_APK_BYTES && TRANSFER_SHA256.matches(transfer.sha256))
    if (!cacheDir.isDirectory) cacheDir.mkdirs()

    if (hasVerifiedFile(finalFile, expectedBytes, transfer.sha256)) {
      onProgress(expectedBytes.toLong(), expectedBytes.toLong())
      return
    }
    if (finalFile.exists()) finalFile.delete()

    val partFile = File(cacheDir, "${transfer.sha256}.part")
    var existing = if (partFile.isFile) partFile.length() else 0L
    if (existing > expectedBytes.toLong()) {
      partFile.delete()
      existing = 0L
    } else if (existing == expectedBytes.toLong()) {
      if (hasVerifiedFile(partFile, expectedBytes, transfer.sha256)) {
        replaceAtomically(partFile, finalFile)
        onProgress(expectedBytes.toLong(), expectedBytes.toLong())
        return
      }
      partFile.delete()
      existing = 0L
    }

    val uri = URI(transfer.url)
    require(uri.scheme in listOf("http", "https") && uri.host != null && uri.userInfo == null && uri.fragment == null)
    val connection = try {
      uri.toURL().openConnection() as HttpURLConnection
    } catch (error: IOException) {
      throw ForkUpdateTransferInterruptedException("Could not reach the update server.", error)
    }

    try {
      connection.requestMethod = "GET"
      connection.instanceFollowRedirects = false
      connection.connectTimeout = CONNECT_TIMEOUT_MS
      connection.readTimeout = READ_TIMEOUT_MS
      connection.setRequestProperty("Accept-Encoding", "identity")
      for ((name, value) in transfer.headers) connection.setRequestProperty(name, value)
      if (existing > 0L) {
        connection.setRequestProperty("Range", "bytes=$existing-")
      }

      val status = try {
        connection.responseCode
      } catch (error: IOException) {
        throw ForkUpdateTransferInterruptedException("The update download was interrupted.", error)
      }

      val append: Boolean
      var total: Long
      when (status) {
        206 -> {
          if (existing <= 0L) {
            throw ForkUpdateTransferInterruptedException("Unexpected partial response from the update server.")
          }
          val expectedRange = "bytes $existing-${expectedBytes - 1}/$expectedBytes"
          val actualRange = connection.getHeaderField("Content-Range")?.trim()
          val contentLength = connection.getHeaderField("Content-Length")?.toLongOrNull()
          val expectedRemaining = expectedBytes.toLong() - existing
          if (actualRange != expectedRange || (contentLength != null && contentLength != expectedRemaining)) {
            partFile.delete()
            throw ForkUpdateTransferInterruptedException("The resumed update range did not match.")
          }
          append = true
          total = existing
        }
        200 -> {
          val contentLength = connection.getHeaderField("Content-Length")?.toLongOrNull()
          check(contentLength == null || contentLength == expectedBytes.toLong()) { "The update size changed." }
          append = false
          total = 0L
        }
        416 -> {
          partFile.delete()
          throw ForkUpdateTransferInterruptedException("The partial update cache was reset.")
        }
        408, 429, in 500..599 -> {
          throw ForkUpdateTransferInterruptedException("The update server temporarily interrupted the download (HTTP $status).")
        }
        else -> error("The update download is unavailable (HTTP $status).")
      }

      onProgress(total, expectedBytes.toLong())
      var lastReported = total

      try {
        connection.inputStream.use { input ->
          FileOutputStream(partFile, append).use { output ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
              val count = input.read(buffer)
              if (count < 0) break
              total += count
              if (total > expectedBytes.toLong()) {
                output.flush()
                partFile.delete()
                error("The update is larger than expected.")
              }
              output.write(buffer, 0, count)
              if (total - lastReported >= PROGRESS_STEP_BYTES || total == expectedBytes.toLong()) {
                onProgress(total, expectedBytes.toLong())
                lastReported = total
              }
            }
            output.flush()
          }
        }
      } catch (error: IOException) {
        throw ForkUpdateTransferInterruptedException("The update download was interrupted.", error)
      }

      if (total < expectedBytes.toLong()) {
        throw ForkUpdateTransferInterruptedException("The update download paused before finishing.")
      }

      if (ForkApkDelta.digest(partFile) != transfer.sha256) {
        partFile.delete()
        error("The downloaded update failed verification.")
      }
      replaceAtomically(partFile, finalFile)
      onProgress(expectedBytes.toLong(), expectedBytes.toLong())
    } finally {
      connection.disconnect()
    }
  }
}
