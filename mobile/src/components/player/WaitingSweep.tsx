import { StyleSheet } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { usePlaybackStatus } from '@/player/usePlaybackStatus';
import { usePlayerStore } from '@/player/usePlayerStore';

/**
 * Inside a progress track (which clips it): a comet running left to right (short
 * soft tip, long fading tail) while the song waits for the network. Reduce Motion: the glow fades in place.
 */
export function WaitingSweep() {
  const waiting = usePlaybackStatus((s) => s.waiting);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const reducedMotion = useReducedMotion();
  if (!waiting || !isPlaying) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.glow, reducedMotion ? styles.fade : [styles.sweep, { animationTimingFunction: sweepEasing }]]}
    />
  );
}

// Here, not in the StyleSheet: its types don't take a Reanimated easing.
const sweepEasing = cubicBezier(0.3, 0.5, 0.7, 0.85);

const styles = StyleSheet.create({
  glow: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    experimental_backgroundImage:
      'linear-gradient(to right, rgba(255,255,255,0), rgba(255,255,255,0.9) 95%, rgba(255,255,255,0))',
  },
  // One move: fastest at the start, a little slower towards the right edge, where
  // the comet runs out of the track still moving and fades.
  sweep: {
    width: '80%',
    animationName: {
      '0%': { left: '-80%', opacity: 1 },
      '70%': { opacity: 1 },
      '100%': { left: '40%', opacity: 0 },
    },
    animationDuration: 600,
    animationIterationCount: 'infinite',
  },
  fade: {
    width: '100%',
    animationName: { from: { opacity: 0.2 }, to: { opacity: 0.8 } },
    animationDuration: 1000,
    animationDirection: 'alternate',
    animationIterationCount: 'infinite',
  },
});
