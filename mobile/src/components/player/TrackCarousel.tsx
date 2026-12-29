import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
import { blendFrame, getBlend, setBlend, subscribeBlend, type BlendFrame } from '@moodify/shared/player/blend';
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

/** The blend's first frame can come one late. */
const BLEND_START = blendFrame(false, 1, 0);

const clearBlend = () => setBlend(null);

/** One slide of the strip, placed by its distance from the scroll position. */
function Slide({
  index,
  scroll,
  step,
  blend,
  blendIndex,
  itemWidth,
  children,
}: {
  index: number;
  scroll: SharedValue<number>;
  step: number;
  blend?: SharedValue<BlendFrame | null>;
  /** The slide the blend goes into; the one before it goes out. */
  blendIndex: SharedValue<number | null>;
  itemWidth: number;
  children: ReactNode;
}) {
  const style = useAnimatedStyle(() => {
    const into = blendIndex.get();
    const outgoing = into !== null && index === into - 1;
    if (blend && (outgoing || index === into)) {
      const frame = blend.get() ?? BLEND_START;
      const { x, scale, opacity } = outgoing ? frame.from : frame.to;
      return {
        opacity,
        zIndex: outgoing ? 1 : 0,
        transform: [{ translateX: x * itemWidth }, { scale }],
      };
    }
    return {
      opacity: 1,
      zIndex: 0,
      transform: [{ translateX: (index - scroll.get()) * step }, { scale: 1 }],
    };
  });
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
  blend,
  itemWidth = step,
  style,
  testID,
}: {
  /** Distance between slides, and the width of each. */
  step: number;
  canNext: boolean;
  renderItem: (song: Song) => ReactNode;
  /** The running AutoMix blend: its two tracks turn into each other in place. */
  blend?: SharedValue<BlendFrame | null>;
  /** Width of what a slide shows, for the blend. */
  itemWidth?: number;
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
  // Opened in the middle of a blend: its two covers are there at once.
  const [strip, setStrip] = useState<{ index: number; from: Record<number, Song> }>(() => {
    const from: Record<number, Song> = {};
    const running = blend && getBlend();
    if (running) from[-1] = running.from;
    return { index: 0, from };
  });
  const scroll = useSharedValue(0);
  const dragStart = useSharedValue(0);
  const blendIndex = useSharedValue<number | null>(blend && getBlend() ? 0 : null);
  // What the slides show. Moves on together with the strip: the new song must
  // not get into the old one's slide, even for one render (its image reloads).
  const [placed, setPlaced] = useState<{ song: Song | null; prev: Song | null; next: Song | null }>({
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

  // No deps: `placed` follows every render, and only changes with the tracks.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const before = placed;
    if (before.song === song && before.prev === prev && before.next === next) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlaced({ song, prev, next });
    if (!song || !before.song || before.song._id === song._id) return;

    const now = Date.now();
    const rapid = now - changedAt.current < RAPID_MS;
    changedAt.current = now;
    const swipe = swiped.current;
    swiped.current = 0;
    if (blend && getBlend()?.toId === song._id) {
      // The strip moves on at once; the blend holds the two slides in place.
      const index = strip.index + 1;
      setStrip({ index, from: { [strip.index]: before.song } });
      cancelAnimation(scroll);
      scroll.set(index);
      blendIndex.set(index);
      return;
    }
    blendIndex.set(null);
    // A track picked by hand, or fast skipping with the buttons: swap in place.
    if (!swipe && (pickedByHand || rapid)) return settle();

    const back = before.prev?._id === song._id && before.next?._id !== song._id;
    const direction = swipe || (back ? -1 : 1);
    const index = strip.index + direction;
    setStrip({ index, from: { [strip.index]: before.song } });
    slideTo(index);
  });

  const blends = blend !== undefined;
  useEffect(() => {
    if (!blends) return;
    return subscribeBlend(() => {
      if (getBlend()) return;
      blendIndex.set(null);
      settle();
    });
  }, [blends, blendIndex, settle]);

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
      // The finger takes over: the current track in its place.
      if (blendIndex.get() !== null) {
        blendIndex.set(null);
        scheduleOnRN(clearBlend);
      }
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

  const current = placed.song?._id === song?._id ? { song, prev, next } : placed;
  const slides = [-1, 0, 1].flatMap((offset) => {
    const at = index + offset;
    const neighbour = offset === -1 ? current.prev : offset === 1 ? current.next : null;
    const shown = offset === 0 ? current.song : at in strip.from ? strip.from[at] : neighbour;
    return shown ? [{ at, song: shown }] : [];
  });

  return (
    <GestureDetector gesture={pan}>
      <View testID={testID} style={[styles.box, style]}>
        {slides.map((slide) => (
          <Slide key={slide.at} index={slide.at} scroll={scroll} step={step} blend={blend} blendIndex={blendIndex} itemWidth={itemWidth}>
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
