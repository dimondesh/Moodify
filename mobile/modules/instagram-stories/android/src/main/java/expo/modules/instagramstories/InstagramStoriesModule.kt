package expo.modules.instagramstories

import android.content.Context
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val INSTAGRAM = "com.instagram.android"

/** Opens a new Instagram story with a picture on it. */
class InstagramStoriesModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun storyIntent() =
    Intent("com.instagram.share.ADD_TO_STORY").setType("image/png").setPackage(INSTAGRAM)

  override fun definition() = ModuleDefinition {
    Name("InstagramStories")

    Function("isAvailable") {
      storyIntent().resolveActivity(context.packageManager) != null
    }

    AsyncFunction("share") { sticker: Uri, top: String, bottom: String, appId: String ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      activity.grantUriPermission(INSTAGRAM, sticker, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      activity.startActivity(
        storyIntent()
          .putExtra("source_application", appId)
          .putExtra("interactive_asset_uri", sticker)
          .putExtra("top_background_color", top)
          .putExtra("bottom_background_color", bottom)
      )
    }.runOnQueue(Queues.MAIN)
  }
}
