import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  blendEnd,
  blendFrame,
  getBlend,
  holdsUntilDrop,
  subscribeBlend,
  type Blend,
  type BlendFrame,
} from '@moodify/shared/player/blend';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useReducedMotion } from './useReducedMotion';

/**
 * The AutoMix blend on the screen (web: hooks/useBlend). `frame` is null when
 * there is none; it runs on the UI thread and stops while paused.
 */
export function useBlend(): {
  blend: Blend | null;
  /** The blend before its drop, while the texts are still the outgoing song's. Never a quick one. */
  held: Blend | null;
  frame: SharedValue<BlendFrame | null>;
} {
  const running = useSyncExternalStore(subscribeBlend, getBlend);
  const reducedMotion = useReducedMotion();
  const blend = reducedMotion ? null : running;
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const [dropped, setDropped] = useState<Blend | null>(null);
  const [foregrounded, setForegrounded] = useState(0);

  const time = useSharedValue(0);
  const shape = useSharedValue<Pick<Blend, 'quick' | 'drop' | 'sameCover'> | null>(null);
  const frame = useDerivedValue(() => {
    const s = shape.get();
    return s && blendFrame(s.quick, s.drop, time.get(), s.sameCover);
  });

  // Animations stand still in the background, the music doesn't.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setForegrounded((n) => n + 1);
    });
    return () => sub.remove();
  }, []);

  useLayoutEffect(() => {
    if (!blend) {
      // Not before the colour layer is gone: without a frame it uncovers the old colour.
      const timer = setTimeout(() => shape.set(null), 100);
      return () => clearTimeout(timer);
    }
    const now = blend.elapsed();
    const end = blendEnd(blend.quick, blend.drop);
    shape.set({ quick: blend.quick, drop: blend.drop, sameCover: blend.sameCover });
    time.set(now);
    if (!isPlaying || now >= end) return;
    time.set(
      withTiming(end, {
        duration: (end - now) * 1000,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      }),
    );
    return () => cancelAnimation(time);
  }, [blend, isPlaying, foregrounded, shape, time]);

  const markDropped = () => setDropped(getBlend());
  useAnimatedReaction(
    () => {
      const s = shape.get();
      return s !== null && time.get() >= s.drop;
    },
    (past, before) => {
      if (past && !before) scheduleOnRN(markDropped);
    },
  );

  const held = blend && holdsUntilDrop(blend) && dropped !== blend ? blend : null;
  return { blend, held, frame };
}
