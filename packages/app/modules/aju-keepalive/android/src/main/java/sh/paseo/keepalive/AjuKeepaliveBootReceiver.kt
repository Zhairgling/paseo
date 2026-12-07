package sh.paseo.keepalive

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class AjuKeepaliveBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (
      action == Intent.ACTION_BOOT_COMPLETED ||
      action == Intent.ACTION_MY_PACKAGE_REPLACED ||
      action == "android.intent.action.QUICKBOOT_POWERON"
    ) {
      AjuKeepaliveService.start(context.applicationContext)
    }
  }
}
