package expo.modules.t3nativecontrols

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.BufferedReader
import java.io.Closeable
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class ForkUpdateTransferTest {
  @get:Rule val folder = TemporaryFolder()

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).forkHex()

  private class TinyHttpServer(
    handler: (headers: Map<String, String>, output: OutputStream) -> Unit,
  ) : Closeable {
    private val socket = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
    val port: Int = socket.localPort
    @Volatile private var running = true
    private val worker = thread(isDaemon = true) {
      while (running) {
        val client = try {
          socket.accept()
        } catch (_: Exception) {
          break
        }
        try {
          client.use { conn ->
            val reader = BufferedReader(InputStreamReader(conn.getInputStream(), Charsets.ISO_8859_1))
            val requestLine = reader.readLine() ?: return@use
            if (requestLine.isEmpty()) return@use
            val headers = linkedMapOf<String, String>()
            while (true) {
              val line = reader.readLine() ?: break
              if (line.isEmpty()) break
              val colon = line.indexOf(':')
              if (colon > 0) {
                headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
              }
            }
            val output = conn.getOutputStream()
            handler(headers, output)
            output.flush()
          }
        } catch (_: Exception) {
          // Expected when tests simulate interrupted streams.
        }
      }
    }

    override fun close() {
      running = false
      runCatching { socket.close() }
      worker.join(2000)
    }
  }

  private fun writeResponse(
    output: OutputStream,
    status: String,
    headers: Map<String, String>,
    body: ByteArray = ByteArray(0),
    offset: Int = 0,
    length: Int = body.size - offset,
  ) {
    val head = buildString {
      append("HTTP/1.1 ").append(status).append("\r\n")
      for ((k, v) in headers) append(k).append(": ").append(v).append("\r\n")
      append("Connection: close\r\n\r\n")
    }
    output.write(head.toByteArray(Charsets.ISO_8859_1))
    if (length > 0) output.write(body, offset, length)
    output.flush()
  }

  @Test fun resumesPartialDownloadUsingRangeAndCachesVerifiedFile() {
    val payload = ByteArray(100_000) { (it % 251).toByte() }
    val digest = sha256(payload)
    val requests = AtomicInteger(0)
    val sawRanges = mutableListOf<String?>()

    TinyHttpServer { headers, output ->
      val call = requests.incrementAndGet()
      val range = headers["range"]
      sawRanges += range
      if (call == 1) {
        // Simulate screen-off socket drop halfway through a 200 response.
        writeResponse(
          output,
          "200 OK",
          mapOf("Content-Length" to payload.size.toString()),
          payload,
          offset = 0,
          length = 40_000,
        )
      } else {
        val start = range!!.removePrefix("bytes=").removeSuffix("-").toInt()
        val end = payload.size - 1
        val remaining = payload.size - start
        writeResponse(
          output,
          "206 Partial Content",
          mapOf(
            "Content-Range" to "bytes $start-$end/${payload.size}",
            "Content-Length" to remaining.toString(),
          ),
          payload,
          offset = start,
          length = remaining,
        )
      }
    }.use { server ->
      val cacheDir = folder.newFolder("fork-updates")
      val finalFile = File(cacheDir, "$digest.apk")
      val transfer = ForkUpdateDownload(
        url = "http://127.0.0.1:${server.port}/update",
        headers = mapOf("Authorization" to "Bearer test-1"),
        bytes = payload.size,
        sha256 = digest,
      )

      assertThrows(ForkUpdateTransferInterruptedException::class.java) {
        ForkUpdateTransfer.downloadToVerifiedFile(cacheDir, finalFile, transfer)
      }
      val partFile = File(cacheDir, "$digest.part")
      assertTrue(partFile.isFile)
      assertEquals(40_000L, partFile.length())
      assertFalse(finalFile.exists())

      val progressUpdates = mutableListOf<Long>()
      ForkUpdateTransfer.downloadToVerifiedFile(
        cacheDir,
        finalFile,
        transfer.copy(headers = mapOf("Authorization" to "Bearer test-2")),
      ) { received, _ -> progressUpdates += received }

      assertTrue(finalFile.isFile)
      assertFalse(partFile.exists())
      assertEquals(digest, ForkApkDelta.digest(finalFile))
      assertEquals(listOf(null, "bytes=40000-"), sawRanges)
      assertEquals(payload.size.toLong(), progressUpdates.last())

      // Third call must hit the verified cache without touching HTTP.
      ForkUpdateTransfer.downloadToVerifiedFile(cacheDir, finalFile, transfer)
      assertEquals(2, requests.get())
    }
  }

  @Test fun fallsBackCleanlyWhenServerIgnoresRangeAndReturns200() {
    val payload = "harnessy-full-fallback-payload".repeat(200).toByteArray()
    val digest = sha256(payload)
    val cacheDir = folder.newFolder("fork-updates-fallback")
    val partFile = File(cacheDir, "$digest.part").apply {
      writeBytes(payload.copyOfRange(0, 50))
    }
    val finalFile = File(cacheDir, "$digest.apk")

    TinyHttpServer { _, output ->
      writeResponse(
        output,
        "200 OK",
        mapOf("Content-Length" to payload.size.toString()),
        payload,
      )
    }.use { server ->
      val transfer = ForkUpdateDownload(
        url = "http://127.0.0.1:${server.port}/update",
        headers = emptyMap(),
        bytes = payload.size,
        sha256 = digest,
      )
      ForkUpdateTransfer.downloadToVerifiedFile(cacheDir, finalFile, transfer)
      assertTrue(finalFile.isFile)
      assertFalse(partFile.exists())
      assertEquals(digest, ForkApkDelta.digest(finalFile))
    }
  }

  @Test fun clearsCorruptedPartialOn416AndPrunesOldCacheFiles() {
    val payload = "harnessy-reset-test".toByteArray()
    val digest = sha256(payload)
    val cacheDir = folder.newFolder("fork-updates-reset")
    val stale = File(cacheDir, "stale.apk").apply { writeText("old") }
    val partFile = File(cacheDir, "$digest.part").apply { writeText("junk") }
    val finalFile = File(cacheDir, "$digest.apk")

    ForkUpdateTransfer.pruneCache(cacheDir, setOf(finalFile.name, partFile.name))
    assertFalse(stale.exists())
    assertTrue(partFile.exists())

    TinyHttpServer { headers, output ->
      if (headers["range"] != null) {
        writeResponse(output, "416 Range Not Satisfiable", mapOf("Content-Length" to "0"))
      } else {
        writeResponse(
          output,
          "200 OK",
          mapOf("Content-Length" to payload.size.toString()),
          payload,
        )
      }
    }.use { server ->
      val transfer = ForkUpdateDownload(
        url = "http://127.0.0.1:${server.port}/update",
        headers = emptyMap(),
        bytes = payload.size,
        sha256 = digest,
      )
      assertThrows(ForkUpdateTransferInterruptedException::class.java) {
        ForkUpdateTransfer.downloadToVerifiedFile(cacheDir, finalFile, transfer)
      }
      assertFalse(partFile.exists())

      ForkUpdateTransfer.downloadToVerifiedFile(cacheDir, finalFile, transfer)
      assertTrue(finalFile.isFile)
      assertEquals(digest, ForkApkDelta.digest(finalFile))
    }
  }
}
