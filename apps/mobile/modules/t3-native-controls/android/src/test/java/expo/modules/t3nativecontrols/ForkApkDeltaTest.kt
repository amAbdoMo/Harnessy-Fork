package expo.modules.t3nativecontrols

import java.io.DataOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ForkApkDeltaTest {
  @get:Rule val folder = TemporaryFolder()

  @Test fun rebuildsTheExactTargetFromExistingAndChangedRanges() {
    val base = folder.newFile().apply { writeText("old words") }
    val patch = folder.newFile()
    DataOutputStream(patch.outputStream()).use { output ->
      output.writeBytes("HYD1")
      output.writeInt(2)
      output.writeInt(-1)
      output.writeInt(4)
      output.writeBytes("new ")
      output.writeInt(4)
      output.writeInt(5)
    }
    val rebuilt = folder.newFile()
    val digest = ForkApkDelta.apply(base, patch, rebuilt, 9)
    assertEquals("new words", rebuilt.readText())
    assertEquals(ForkApkDelta.digest(rebuilt), digest)
    assertThrows(IllegalArgumentException::class.java) { ForkApkDelta.apply(base, patch, rebuilt, 8) }
  }

  @Test fun rejectsRangesOutsideTheInstalledApk() {
    val base = folder.newFile().apply { writeText("base") }
    val patch = folder.newFile()
    DataOutputStream(patch.outputStream()).use { output ->
      output.writeBytes("HYD1")
      output.writeInt(1)
      output.writeInt(4)
      output.writeInt(1)
    }
    assertThrows(IllegalArgumentException::class.java) {
      ForkApkDelta.apply(base, patch, folder.newFile(), 1)
    }
  }
}
