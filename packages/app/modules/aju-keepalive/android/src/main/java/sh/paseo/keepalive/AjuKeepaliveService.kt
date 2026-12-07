package sh.paseo.keepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

class AjuKeepaliveService : Service() {
  companion object {
    private const val CHANNEL_ID = "ajucode_keepalive"
    private const val CHANNEL_NAME = "Connexion ajucode"
    private const val NOTIFICATION_ID = 41001
    private const val HEADLESS_TASK_NAME = "AjuKeepaliveTask"
    private const val TICK_INTERVAL_MS = 15_000L

    @Volatile
    var isRunning: Boolean = false
      private set

    fun start(context: Context): Boolean {
      return try {
        val intent = Intent(context, AjuKeepaliveService::class.java)
        context.startForegroundService(intent)
        true
      } catch (_: Throwable) {
        false
      }
    }

    fun stop(context: Context): Boolean {
      return try {
        context.stopService(Intent(context, AjuKeepaliveService::class.java))
      } catch (_: Throwable) {
        false
      }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var wakeLock: PowerManager.WakeLock? = null
  private var headlessTaskId: Int = -1
  private var pendingReactListener: ReactInstanceEventListener? = null

  private val tickRunnable = object : Runnable {
    override fun run() {
      if (!isRunning) return
      AjuKeepaliveModule.emitTick()
      handler.postDelayed(this, TICK_INTERVAL_MS)
    }
  }

  override fun onCreate() {
    super.onCreate()
    isRunning = true
    createNotificationChannel()
    acquireWakeLock()
    startForegroundWithType()
    ensureHeadlessTaskStarted()
    handler.removeCallbacks(tickRunnable)
    handler.postDelayed(tickRunnable, TICK_INTERVAL_MS)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    isRunning = true
    startForegroundWithType()
    ensureHeadlessTaskStarted()
    return START_STICKY
  }

  override fun onDestroy() {
    isRunning = false
    handler.removeCallbacks(tickRunnable)
    detachReactListener()
    finishHeadlessTask()
    releaseWakeLock()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun startForegroundWithType() {
    val notification = buildNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun createNotificationChannel() {
    val manager = getSystemService(NotificationManager::class.java) ?: return
    val channel = NotificationChannel(
      CHANNEL_ID,
      CHANNEL_NAME,
      NotificationManager.IMPORTANCE_MIN,
    ).apply {
      description = "Maintient la connexion en arrière-plan aux agents ajucode"
      setShowBadge(false)
      enableLights(false)
      enableVibration(false)
      setSound(null, null)
    }
    manager.createNotificationChannel(channel)
  }

  private fun buildNotification(): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pendingIntent = if (launchIntent != null) {
      PendingIntent.getActivity(
        this,
        0,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    } else {
      null
    }

    val drawableIcon = resources.getIdentifier("notification_icon", "drawable", packageName)
    val smallIcon = if (drawableIcon != 0) drawableIcon else applicationInfo.icon

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("ajucode connecté")
      .setContentText("Connexion active en arrière-plan")
      .setSmallIcon(smallIcon)
      .setOngoing(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setShowWhen(false)
      .apply {
        if (pendingIntent != null) {
          setContentIntent(pendingIntent)
        }
      }
      .build()
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val powerManager = getSystemService(PowerManager::class.java) ?: return
    wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ajucode:keepalive").apply {
      setReferenceCounted(false)
      acquire()
    }
  }

  private fun releaseWakeLock() {
    try {
      if (wakeLock?.isHeld == true) {
        wakeLock?.release()
      }
    } catch (_: Throwable) {
      // Ignore already released wakelock.
    } finally {
      wakeLock = null
    }
  }

  private fun ensureHeadlessTaskStarted() {
    if (headlessTaskId > 0) return
    val reactApp = application as? ReactApplication ?: return
    val reactHost = reactApp.reactHost ?: return
    val existingContext = reactHost.currentReactContext
    if (existingContext != null) {
      startHeadlessTask(existingContext)
      return
    }
    if (pendingReactListener != null) return
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        reactHost.removeReactInstanceEventListener(this)
        if (pendingReactListener === this) {
          pendingReactListener = null
        }
        handler.post {
          if (isRunning) {
            startHeadlessTask(context)
          }
        }
      }
    }
    pendingReactListener = listener
    reactHost.addReactInstanceEventListener(listener)
    try {
      reactHost.start()
    } catch (_: Throwable) {
      // Ignore if ReactHost is already starting.
    }
  }

  private fun detachReactListener() {
    val listener = pendingReactListener ?: return
    pendingReactListener = null
    val reactApp = application as? ReactApplication ?: return
    reactApp.reactHost?.removeReactInstanceEventListener(listener)
  }

  private fun startHeadlessTask(context: ReactContext) {
    if (headlessTaskId > 0) return
    try {
      val taskContext = HeadlessJsTaskContext.getInstance(context)
      val config = HeadlessJsTaskConfig(
        HEADLESS_TASK_NAME,
        Arguments.createMap(),
        0,
        true,
      )
      headlessTaskId = taskContext.startTask(config)
    } catch (_: Throwable) {
      headlessTaskId = -1
    }
  }

  private fun finishHeadlessTask() {
    val taskId = headlessTaskId
    if (taskId <= 0) return
    headlessTaskId = -1
    val reactApp = application as? ReactApplication ?: return
    val context = reactApp.reactHost?.currentReactContext ?: return
    try {
      val taskContext = HeadlessJsTaskContext.getInstance(context)
      if (taskContext.isTaskRunning(taskId)) {
        taskContext.finishTask(taskId)
      }
    } catch (_: Throwable) {
      // Ignore during teardown.
    }
  }
}
