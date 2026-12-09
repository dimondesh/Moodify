import { StyleSheet, View } from 'react-native';
import Animated, { steps } from 'react-native-reanimated';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors } from '@/theme';

const SIZE = 12;
const jump = {
  '0%': { height: SIZE * 0.2 },
  '25%': { height: SIZE * 0.8 },
  '50%': { height: SIZE * 0.4 },
  '75%': { height: SIZE },
  '100%': { height: SIZE * 0.3 },
};
/** Duration, delay (ms) and steps of each bar. */
const BARS = [
  [1200, 0, 5],
  [1000, 200, 4],
  [1300, 100, 6],
  [1100, 300, 5],
] as const;

/** "This track is playing" bars (web: EqualizerTitle, same timings). */
export function Equalizer() {
  // Reduce Motion: still bars of different heights.
  const reducedMotion = useReducedMotion();
  return (
    <View style={styles.box}>
      {BARS.map(([duration, delay, count]) => (
        <Animated.View
          key={delay}
          style={[
            styles.bar,
            reducedMotion ? { height: SIZE * (0.4 + (delay / 300) * 0.6) } : {
              animationName: jump,
              animationDuration: duration,
              animationDelay: delay,
              animationTimingFunction: steps(count, 'jump-end'),
              animationIterationCount: 'infinite',
              animationFillMode: 'backwards',
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: SIZE, height: SIZE, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  bar: { width: 1, backgroundColor: colors.primary },
});
