package sh.paseo.keepalive

import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

class AjuKeepaliveModule : Module() {
  companion object {
    @Volatile
    private var activeModule: WeakReference<AjuKeepaliveModule>? = null

    fun emitTick() {
      val module = activeModule?.get() ?: return
      try {
        module.sendEvent(
          "onKeepaliveTick",
          mapOf("timestamp" to System.currentTimeMillis().toDouble()),
        )
      } catch (_: Throwable) {
        // Ignore if JS runtime is not ready yet.
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("AjuKeepalive")

    Events("onKeepaliveTick")

    OnCreate {
      activeModule = WeakReference(this@AjuKeepaliveModule)
    }

    OnDestroy {
      if (activeModule?.get() === this@AjuKeepaliveModule) {
        activeModule = null
      }
    }

    Function("startService") {
      val context = appContext.reactContext ?: return@Function false
      AjuKeepaliveService.start(context)
    }

    Function("stopService") {
      val context = appContext.reactContext ?: return@Function false
      AjuKeepaliveService.stop(context)
    }

    Function("isServiceRunning") {
      AjuKeepaliveService.isRunning
    }

    Function("isIgnoringBatteryOptimizations") {
      val context = appContext.reactContext ?: return@Function false
      val powerManager = context.getSystemService(PowerManager::class.java) ?: return@Function false
      powerManager.isIgnoringBatteryOptimizations(context.packageName)
    }

    Function("requestIgnoreBatteryOptimizations") {
      val context = appContext.reactContext ?: return@Function false
      val powerManager = context.getSystemService(PowerManager::class.java) ?: return@Function false
      if (powerManager.isIgnoringBatteryOptimizations(context.packageName)) {
        return@Function true
      }
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
        data = Uri.parse("package:${context.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      val activity = appContext.currentActivity
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        context.startActivity(intent)
      }
      true
    }
  }
}
