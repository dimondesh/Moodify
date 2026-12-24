import { router } from 'expo-router';
import { usePanGesture, type useNativeGesture } from 'react-native-gesture-handler';
import { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

/** A swipe this long (pt) or this fast (pt/s) closes the screen. */
const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 800;

const close = () => router.back();

/**
 * Drag a transparent modal down to close it. With a scroll view inside, pass its
 * native gesture and keep `scrollY` current: the screen moves only from the top.
 */
export function useSwipeDownToClose(
  scroll?: ReturnType<typeof useNativeGesture>,
  enabled = true,
) {
  const dragY = useSharedValue(0);
  const scrollY = useSharedValue(0);
  /** Finger travel spent scrolling, before the list reached its top. */
  const skipped = useSharedValue(0);
  const gesture = usePanGesture({
    enabled,
    // Downwards only: horizontal drags belong to the seek bar.
    activeOffsetY: 12,
    failOffsetX: [-20, 20],
    simultaneousWith: scroll,
    onActivate: () => {
      'worklet';
      skipped.set(0);
    },
    onUpdate: (e) => {
      'worklet';
      if (scrollY.get() > 0) skipped.set(e.translationY);
      dragY.set(Math.max(0, e.translationY - skipped.get()));
    },
    onDeactivate: (e) => {
      'worklet';
      const dragged = dragY.get();
      if (!e.canceled && (dragged > CLOSE_DISTANCE || (dragged > 0 && e.velocityY > CLOSE_VELOCITY))) {
        scheduleOnRN(close);
      } else {
        dragY.set(withTiming(0));
      }
    },
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.get() }] }));
  return { gesture, style, scrollY };
}
