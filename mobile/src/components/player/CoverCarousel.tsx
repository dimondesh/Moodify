import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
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
import type { ImageVariant, Song } from '@moodify/shared/types';
import { Cover } from '@/components/Cover';
import { tap } from '@/lib/haptics';
import { usePlayerStore } from '@/player/usePlayerStore';
import { radius } from '@/theme';

/** Changes closer together than this don't slide: the cover just cross-fades. */
const RAPID_MS = 600;
/** A swipe this far (share of a step) or this fast (pt/s) changes the track. */
const SWIPE_SHARE = 0.35;
const SWIPE_VELOCITY = 600;
const SPRING = { duration: 380, dampingRatio: 1 };

type Images = ImageVariant[] | null | undefined;

/** One cover of the strip, placed by its distance from the scroll position. */
function Slide({
  index,
  scroll,
  step,
  size,
  images,
}: {
  index: number;
  scroll: SharedValue<number>;
  step: number;
  size: number;
  images: Images;
}) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: (index - scroll.get()) * step }],
  }));
  return (
    <Animated.View style={[styles.slide, { width: size, height: size }, style]}>
      <Cover images={images} size={size} rounded={radius.lg} />
    </Animated.View>
  );
}

/**
 * The player's cover. Swiping it changes the track; a change from elsewhere
 * slides it too. The neighbours wait off screen so their images are loaded.
 */
export function CoverCarousel({ size, canNext }: { size: number; canNext: boolean }) {
  const { width } = useWindowDimensions();
  const song = usePlayerStore((s) => s.currentSong);
  // playNext skips on in repeat-one too; peekNextSong is about the track ending.
  const next = usePlayerStore((s) =>
    peekNextSong(s.repeatMode === 'one' ? { ...s, repeatMode: 'off' } : s),
  );
  const prev = usePlayerStore(peekPreviousSong);

  // `index` is the current cover's place on an endless strip; `from` keeps the
  // cover being left behind unchanged until the slide ends.
  const [strip, setStrip] = useState<{ index: number; from: Record<number, Images> }>({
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
    // Skipping fast with the buttons: swap in place.
    if (rapid && !swipe) return settle();

    const back = before.prev?._id === song._id && before.next?._id !== song._id;
    const direction = swipe || (back ? -1 : 1);
    const index = strip.index + direction;
    setStrip({ index, from: { [strip.index]: before.song.images } });
    slideTo(index);
  });

  const commit = async (direction: number) => {
    if (swiped.current) return;
    swiped.current = direction;
    tap();
    const id = song?._id;
    const { playNext, playPrevious } = usePlayerStore.getState();
    // A swipe back shows the previous cover, so go there rather than restart.
    if (direction < 0) usePlayerStore.setState({ currentTime: 0 });
    await (direction > 0 ? playNext() : playPrevious());
    // Nothing changed (end of queue, load error): return to the current cover.
    if (usePlayerStore.getState().currentSong?._id === id) {
      swiped.current = 0;
      slideTo(strip.index);
    }
  };

  // A screen apart: only the current cover shows at rest.
  const step = width;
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
    const shown = offset === 0 ? song : neighbour;
    if (at in strip.from && offset !== 0) return [{ at, images: strip.from[at] }];
    return shown ? [{ at, images: shown.images }] : [];
  });

  return (
    <GestureDetector gesture={pan}>
      <View testID="player-cover" style={[styles.box, { width, height: size }]}>
        {slides.map(({ at, images }) => (
          <Slide key={at} index={at} scroll={scroll} step={step} size={size} images={images} />
        ))}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: 'center', alignItems: 'center' },
  slide: { position: 'absolute' },
});
