package expo.modules.t3nativecontrols

import java.io.DataInputStream
import java.io.File
import java.io.RandomAccessFile
import java.security.DigestOutputStream
import java.security.MessageDigest

internal const val MAX_FORK_APK_BYTES = 300 * 1024 * 1024
private const val MAX_RECORDS = 65_536
private const val HYD1 = 0x48594431

/** Applies the same bounded byte-copy format used by the Harnessy staging updater. */
internal object ForkApkDelta {
  fun apply(source: File, patch: File, target: File, targetBytes: Int): String {
    require(targetBytes in 1..MAX_FORK_APK_BYTES)
    require(source.length() in 1L..MAX_FORK_APK_BYTES.toLong())
    require(patch.length() in 1L..MAX_FORK_APK_BYTES.toLong())
    val digest = MessageDigest.getInstance("SHA-256")
    DataInputStream(patch.inputStream().buffered()).use { input ->
      RandomAccessFile(source, "r").use { base ->
        DigestOutputStream(target.outputStream().buffered(), digest).use { output ->
          reconstruct(input, base, output, targetBytes)
        }
      }
    }
    return digest.digest().forkHex()
  }

  private fun reconstruct(
    input: DataInputStream,
    base: RandomAccessFile,
    output: DigestOutputStream,
    targetBytes: Int,
  ) {
    require(input.readInt() == HYD1) { "The Android delta header is invalid." }
    val records = input.readInt()
    require(records in 1..MAX_RECORDS) { "The Android delta record count is invalid." }
    val buffer = ByteArray(64 * 1024)
    var remainingOutput = targetBytes
    repeat(records) {
      val offset = input.readInt()
      val length = input.readInt()
      require(length in 1..remainingOutput) { "The Android delta record length is invalid." }
      if (offset != -1) {
        require(offset >= 0 && offset.toLong() + length <= base.length()) {
          "The Android delta reads outside the installed APK."
        }
        base.seek(offset.toLong())
      }
      var remainingRecord = length
      while (remainingRecord > 0) {
        val count = minOf(remainingRecord, buffer.size)
        if (offset == -1) input.readFully(buffer, 0, count) else base.readFully(buffer, 0, count)
        output.write(buffer, 0, count)
        remainingRecord -= count
      }
      remainingOutput -= length
    }
    require(remainingOutput == 0 && input.read() == -1) { "The Android delta output size is invalid." }
  }

  fun digest(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        digest.update(buffer, 0, count)
      }
    }
    return digest.digest().forkHex()
  }
}

internal fun ByteArray.forkHex(): String = joinToString("") { "%02x".format(it.toInt() and 0xff) }
