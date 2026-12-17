package expo.modules.t3nativecontrols

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean

private const val PROGRESS_CHANNEL_ID = "fork-update-progress"
private const val READY_CHANNEL_ID = "fork-update-ready"
private const val PROGRESS_NOTIFICATION_ID = 73420
private const val READY_NOTIFICATION_ID = 73421
private const val WAKE_LOCK_TIMEOUT_MS = 10 * 60 * 1000L

/** Keeps fork APK downloads alive across app switches and screen-off transitions. */
class ForkUpdateForegroundService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!active.get()) {
      stopSelf(startId)
      return START_NOT_STICKY
    }
    ensureChannels(this)
    val notification = buildProgressNotification(this, currentState)
    val serviceType =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
    try {
      ServiceCompat.startForeground(this, PROGRESS_NOTIFICATION_ID, notification, serviceType)
      running.set(true)
      acquireWakeLock()
    } catch (_: RuntimeException) {
      running.set(false)
      stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf(startId)
  }

  override fun onDestroy() {
    running.set(false)
    releaseWakeLock()
    super.onDestroy()
  }

  private fun acquireWakeLock() {
    val power = getSystemService(PowerManager::class.java) ?: return
    val lock = wakeLock ?: power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "$packageName:ForkUpdate").apply {
      setReferenceCounted(false)
      wakeLock = this
    }
    runCatching { lock.acquire(WAKE_LOCK_TIMEOUT_MS) }
  }

  private fun releaseWakeLock() {
    val lock = wakeLock ?: return
    wakeLock = null
    runCatching { if (lock.isHeld) lock.release() }
  }

  internal data class NotificationState(
    val title: String = "Updating Harnessy",
    val text: String = "Downloading update…",
    val progress: Int = 0,
    val max: Int = 0,
    val indeterminate: Boolean = true,
  )

  companion object {
    private val active = AtomicBoolean(false)
    private val running = AtomicBoolean(false)
    @Volatile private var currentState = NotificationState()

    fun start(context: Context, title: String, text: String) {
      val appContext = context.applicationContext
      ensureChannels(appContext)
      currentState = NotificationState(title = title, text = text, indeterminate = true)
      active.set(true)
      cancelReadyNotification(appContext)
      val intent = Intent(appContext, ForkUpdateForegroundService::class.java)
      runCatching { ContextCompat.startForegroundService(appContext, intent) }
    }

    fun updateProgress(
      context: Context,
      title: String,
      text: String,
      receivedBytes: Long,
      totalBytes: Long,
      indeterminate: Boolean = false,
    ) {
      if (!active.get()) return
      val appContext = context.applicationContext
      val percent =
        if (!indeterminate && totalBytes > 0L) ((receivedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100) else 0
      currentState = NotificationState(
        title = title,
        text = text,
        progress = percent,
        max = if (indeterminate) 0 else 100,
        indeterminate = indeterminate,
      )
      if (running.get()) {
        runCatching {
          NotificationManagerCompat.from(appContext)
            .notify(PROGRESS_NOTIFICATION_ID, buildProgressNotification(appContext, currentState))
        }
      }
    }

    fun stop(context: Context) {
      val appContext = context.applicationContext
      active.set(false)
      runCatching { appContext.stopService(Intent(appContext, ForkUpdateForegroundService::class.java)) }
      runCatching { NotificationManagerCompat.from(appContext).cancel(PROGRESS_NOTIFICATION_ID) }
    }

    fun showReadyNotification(context: Context, version: Int) {
      val appContext = context.applicationContext
      ensureChannels(appContext)
      val notification = NotificationCompat.Builder(appContext, READY_CHANNEL_ID)
        .setSmallIcon(smallIcon(appContext))
        .setContentTitle("Harnessy update ready")
        .setContentText("Tap to install Build $version")
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(launchAppPendingIntent(appContext, READY_NOTIFICATION_ID))
        .build()
      runCatching { NotificationManagerCompat.from(appContext).notify(READY_NOTIFICATION_ID, notification) }
    }

    fun cancelReadyNotification(context: Context) {
      val appContext = context.applicationContext
      runCatching { NotificationManagerCompat.from(appContext).cancel(READY_NOTIFICATION_ID) }
    }

    private fun ensureChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(NotificationManager::class.java) ?: return
      manager.createNotificationChannels(
        listOf(
          NotificationChannel(PROGRESS_CHANNEL_ID, "App updates", NotificationManager.IMPORTANCE_LOW).apply {
            setShowBadge(false)
          },
          NotificationChannel(READY_CHANNEL_ID, "Update ready", NotificationManager.IMPORTANCE_HIGH),
        ),
      )
    }

    private fun buildProgressNotification(context: Context, state: NotificationState): Notification =
      NotificationCompat.Builder(context, PROGRESS_CHANNEL_ID)
        .setSmallIcon(smallIcon(context))
        .setContentTitle(state.title)
        .setContentText(state.text)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        .setProgress(state.max, state.progress, state.indeterminate)
        .setContentIntent(launchAppPendingIntent(context, PROGRESS_NOTIFICATION_ID))
        .build()

    private fun smallIcon(context: Context): Int {
      val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      return if (icon != 0) icon else android.R.drawable.stat_sys_download
    }

    private fun launchAppPendingIntent(context: Context, requestCode: Int): PendingIntent? {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      return PendingIntent.getActivity(
        context,
        requestCode,
        launch,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
  }
}
