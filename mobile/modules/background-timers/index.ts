import { requireOptionalNativeModule } from 'expo';
import { AppRegistry, Platform } from 'react-native';

const TASK = 'MoodifyBackgroundTimers';

const native =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<{ start(taskKey: string): Promise<void> }>('BackgroundTimers')
    : null;

let wanted = false;
let starting = false;
/** Ends the running task. */
let finish: (() => void) | null = null;

if (native) {
  AppRegistry.registerHeadlessTask(TASK, () => () => {
    starting = false;
    return new Promise<void>((resolve) => {
      if (wanted) finish = resolve;
      else resolve();
    });
  });
} else if (Platform.OS === 'android') {
  console.warn('[timers] native module is missing: rebuild the app');
}

/**
 * Android only: React Native stops every JS timer, `setTimeout(…, 0)` included,
 * once the app is in the background. While this is on they keep running.
 */
export function setBackgroundTimers(on: boolean) {
  if (!native) return;
  wanted = on;
  if (!on) {
    finish?.();
    finish = null;
  } else if (!finish && !starting) {
    starting = true;
    native.start(TASK).catch((e: unknown) => {
      starting = false;
      console.warn('[timers] could not start', e);
    });
  }
}
