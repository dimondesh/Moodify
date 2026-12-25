import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors } from '@/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const RING = { cx: 12, cy: 12, r: 10, fill: 'none' } as const;
const LENGTH = 2 * Math.PI * RING.r;

/** The web's ring: a spinning arc until progress arrives, then a gliding one. */
export function ProgressRing({
  progress,
  active = true,
  size = 32,
  stop,
}: {
  progress: number;
  active?: boolean;
  size?: number;
  /** Stop square inside. */
  stop?: boolean;
}) {
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.set(withTiming(progress, { duration: 280 }));
  }, [progress, shown]);
  const arc = useAnimatedProps(() => ({ strokeDashoffset: LENGTH * (1 - shown.get() / 100) }));
  const reducedMotion = useReducedMotion();
  const spinning = active && progress === 0;

  return (
    <View style={[styles.ring, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox="0 0 24 24" style={styles.fromTop}>
        <Circle {...RING} stroke="rgba(255,255,255,0.15)" strokeWidth={2} />
        <AnimatedCircle
          {...RING}
          // Grey while the queue waits (offline, cellular).
          stroke={active ? colors.primary : colors.mutedForeground}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeDasharray={LENGTH}
          animatedProps={arc}
        />
      </Svg>
      {spinning ? (
        <Animated.View style={[StyleSheet.absoluteFill, !reducedMotion && styles.spin]}>
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Circle
              {...RING}
              stroke={colors.primary}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeDasharray={[LENGTH * 0.18, LENGTH * 0.82]}
            />
          </Svg>
        </Animated.View>
      ) : null}
      {stop ? <View style={styles.stop} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { alignItems: 'center', justifyContent: 'center' },
  fromTop: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
  spin: {
    animationName: { from: { transform: [{ rotate: '0deg' }] }, to: { transform: [{ rotate: '360deg' }] } },
    animationDuration: 900,
    animationIterationCount: 'infinite',
    animationTimingFunction: 'linear',
  },
  stop: { width: 10, height: 10, borderRadius: 2, backgroundColor: colors.foreground },
});
