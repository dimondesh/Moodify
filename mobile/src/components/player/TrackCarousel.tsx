import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { peekNextSong, peekPreviousSong } from '@moodify/shared/player/peekNextSong';
import type { Song } from '@moodify/shared/types';
import { tap } from '@/lib/haptics';
import { pickedByHand, usePlayerStore } from '@/player/usePlayerStore';

/** Changes closer together than this don't slide: the slide is swapped in place. */
const RAPID_MS = 600;
/** A swipe this far (share of a step) or this fast (pt/s) changes the track. */
const SWIPE_SHARE = 0.35;
const SWIPE_VELOCITY = 600;
const SPRING = { duration: 380, dampingRatio: 1 };

/** One slide of the strip, placed by its distance from the scroll position. */
function Slide({
  index,
  scroll,
  step,
  children,
}: {
  index: number;
  scroll: SharedValue<number>;
  step: number;
  children: ReactNode;
}) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: (index - scroll.get()) * step }],
  }));
  return <Animated.View style={[styles.slide, { width: step }, style]}>{children}</Animated.View>;
}

/**
 * The current track between its neighbours. Swiping changes the track; skipping and
 * auto-advance slide too, a track picked by hand does not.
 * The neighbours wait off screen so their images are
 * loaded.
 */
export function TrackCarousel({
  step,
  canNext,
  renderItem,
  style,
  testID,
}: {
  /** Distance between slides, and the width of each. */
  step: number;
  canNext: boolean;
  renderItem: (song: Song) => ReactNode;
  style?: StyleProp<ViewStyle>;
  testID: string;
}) {
  const song = usePlayerStore((s) => s.currentSong);
  // A skip turns repeat-one into repeat-all; the peeks are about the track ending.
  const next = usePlayerStore((s) =>
    peekNextSong(s.repeatMode === 'one' ? { ...s, repeatMode: 'all' } : s),
  );
  const prev = usePlayerStore((s) =>
    peekPreviousSong(s.repeatMode === 'one' ? { ...s, repeatMode: 'all' } : s),
  );

  // `index` is the current slide's place on an endless strip; `from` keeps the
  // slide being left behind unchanged until the slide ends.
  const [strip, setStrip] = useState<{ index: number; from: Record<number, Song> }>({
    index: 0,
    from: {},
  });
  const scroll = useSharedValue(0);
  const dragStart = useSharedValue(0);
  const last = useRef<{ song: Song | null; prev: Song | null; next: Song | null }>({
    song,
    prev,
    next,
  });
  const changedAt = useRef(0);
  /** Direction of a swipe whose track hasn't arrived yet. */
  const swiped = useRef(0);

  const settle = useCallback(() => setStrip((s) => ({ ...s, from: {} })), []);
  const slideTo = (index: number) => {
    scroll.set(
      withSpring(index, SPRING, (finished) => {
        'worklet';
        if (finished) scheduleOnRN(settle);
      }),
    );
  };

  // No deps: `last` must follow every render. State only changes with the track.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { song, prev, next };
    if (!song || !before.song || before.song._id === song._id) return;

    const now = Date.now();
    const rapid = now - changedAt.current < RAPID_MS;
    changedAt.current = now;
    const swipe = swiped.current;
    swiped.current = 0;
    // A track picked by hand, or fast skipping with the buttons: swap in place.
    if (!swipe && (pickedByHand || rapid)) return settle();

    const back = before.prev?._id === song._id && before.next?._id !== song._id;
    const direction = swipe || (back ? -1 : 1);
    const index = strip.index + direction;
    setStrip({ index, from: { [strip.index]: before.song } });
    slideTo(index);
  });

  const commit = async (direction: number) => {
    if (swiped.current) return;
    swiped.current = direction;
    tap();
    const id = song?._id;
    const { playNext, playPrevious } = usePlayerStore.getState();
    // A swipe back shows the previous track, so go there rather than restart.
    if (direction < 0) usePlayerStore.setState({ currentTime: 0 });
    await (direction > 0 ? playNext() : playPrevious());
    // Nothing changed (end of queue, load error): return to the current track.
    if (usePlayerStore.getState().currentSong?._id === id) {
      swiped.current = 0;
      slideTo(strip.index);
    }
  };

  const canPrev = Boolean(prev);
  const { index } = strip;
  const pan = usePanGesture({
    // Horizontal only: vertical drags scroll or close the player.
    activeOffsetX: [-12, 12],
    failOffsetY: [-16, 16],
    onActivate: () => {
      'worklet';
      cancelAnimation(scroll);
      dragStart.set(scroll.get());
    },
    onUpdate: (e) => {
      'worklet';
      let offset = dragStart.get() - index - e.translationX / step;
      // Rubber band where there is nothing to go to.
      if ((offset > 0 && !canNext) || (offset < 0 && !canPrev)) offset *= 0.2;
      scroll.set(index + Math.max(-1, Math.min(1, offset)));
    },
    onDeactivate: (e) => {
      'worklet';
      const offset = scroll.get() - index;
      const flung = Math.abs(e.velocityX) > SWIPE_VELOCITY && e.velocityX * offset < 0;
      const direction = offset > 0 ? 1 : -1;
      const allowed = direction > 0 ? canNext : canPrev;
      if (!e.canceled && allowed && (flung || Math.abs(offset) > SWIPE_SHARE)) {
        scroll.set(withSpring(index + direction, SPRING));
        scheduleOnRN(commit, direction);
      } else {
        scroll.set(withSpring(index, SPRING));
      }
    },
  });

  const slides = [-1, 0, 1].flatMap((offset) => {
    const at = index + offset;
    const neighbour = offset === -1 ? prev : offset === 1 ? next : null;
    const shown = offset === 0 ? song : at in strip.from ? strip.from[at] : neighbour;
    return shown ? [{ at, song: shown }] : [];
  });

  return (
    <GestureDetector gesture={pan}>
      <View testID={testID} style={[styles.box, style]}>
        {slides.map((slide) => (
          <Slide key={slide.at} index={slide.at} scroll={scroll} step={step}>
            {renderItem(slide.song)}
          </Slide>
        ))}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center' },
  slide: { position: 'absolute', top: 0, bottom: 0, alignItems: 'center' },
});
