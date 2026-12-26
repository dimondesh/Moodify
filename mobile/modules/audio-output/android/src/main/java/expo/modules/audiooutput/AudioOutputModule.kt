package expo.modules.audiooutput

import android.content.Context
import android.content.Intent
import android.media.MediaRouter
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.mediarouter.app.SystemOutputSwitcherDialogController
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The system's window with headphones and speakers, and the name of the one in use. */
class AudioOutputModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val router: MediaRouter
    get() = context.getSystemService(Context.MEDIA_ROUTER_SERVICE) as MediaRouter

  /** MediaRouter takes callbacks on the main thread only. */
  private val main = Handler(Looper.getMainLooper())

  private val callback = object : MediaRouter.SimpleCallback() {
    override fun onRouteSelected(router: MediaRouter, type: Int, info: MediaRouter.RouteInfo) = changed()
    override fun onRouteChanged(router: MediaRouter, info: MediaRouter.RouteInfo) = changed()
  }

  private fun changed() = sendEvent("onChange")

  override fun definition() = ModuleDefinition {
    Name("AudioOutput")

    Events("onChange")

    Function("getName") {
      val route = router.getSelectedRoute(MediaRouter.ROUTE_TYPE_LIVE_AUDIO)
      if (route?.deviceType == MediaRouter.RouteInfo.DEVICE_TYPE_BLUETOOTH) {
        route.name?.toString()
      } else {
        null
      }
    }

    AsyncFunction("showPicker") {
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      // Missing on old versions and on some makers' builds.
      if (!SystemOutputSwitcherDialogController.showDialog(activity)) {
        activity.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
      }
    }.runOnQueue(Queues.MAIN)

    OnStartObserving {
      main.post {
        router.addCallback(MediaRouter.ROUTE_TYPE_LIVE_AUDIO, callback)
      }
    }

    OnStopObserving {
      main.post { router.removeCallback(callback) }
    }
  }
}
