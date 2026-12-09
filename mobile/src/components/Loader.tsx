import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, spacing } from '@/theme';

const DOT = 14;
const pulse = {
  '0%': { transform: [{ scale: 0.55 }], opacity: 0.35 },
  '35%': { transform: [{ scale: 1 }], opacity: 1 },
  '70%': { transform: [{ scale: 0.55 }], opacity: 0.35 },
  '100%': { transform: [{ scale: 0.55 }], opacity: 0.35 },
};

/** Three pulsing dots (web: MoodifyLoader, same timings); still with Reduce Motion. */
export function Loader({ style }: { style?: StyleProp<ViewStyle> }) {
  const reducedMotion = useReducedMotion();
  return (
    <View accessibilityRole="progressbar" style={[styles.row, style]}>
      {[0, 200, 400].map((delay) => (
        <Animated.View
          key={delay}
          style={[
            styles.dot,
            reducedMotion ? styles.still : {
              animationName: pulse,
              animationDuration: 1200,
              animationDelay: delay,
              animationTimingFunction: cubicBezier(0.42, 0, 0.58, 1),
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
  row: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.md },
  still: { opacity: 0.7 },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.primary },
});
