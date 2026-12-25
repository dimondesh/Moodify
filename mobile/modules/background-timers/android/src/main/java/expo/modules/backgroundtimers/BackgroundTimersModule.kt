package expo.modules.backgroundtimers

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Starts a headless JS task: while one runs, React Native keeps JS timers going
 * in the background. The task ends when its JS promise resolves (index.ts).
 */
class BackgroundTimersModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BackgroundTimers")

    AsyncFunction("start") { taskKey: String ->
      val context = appContext.reactContext as? ReactContext
        ?: throw Exceptions.ReactContextLost()
      HeadlessJsTaskContext.getInstance(context)
        .startTask(HeadlessJsTaskConfig(taskKey, Arguments.createMap(), 0, true))
      Unit
    }.runOnQueue(Queues.MAIN)
  }
}
