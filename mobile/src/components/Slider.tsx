import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import { colors } from '@/theme';

/**
 * Value slider (web: ui/Slider). Drag or tap; the value changes live.
 * `vertical`: bottom = min (the EQ bands).
 */
export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  vertical = false,
  disabled = false,
  label,
  testID,
  style,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  vertical?: boolean;
  disabled?: boolean;
  label: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const [length, setLength] = useState(0);
  const [active, setActive] = useState(false);

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const snap = (v: number) => clamp(Math.round((v - min) / step) * step + min);
  const valueAt = (x: number, y: number) => {
    if (length <= 0) return value;
    const pos = vertical ? 1 - y / length : x / length;
    return snap(min + Math.min(1, Math.max(0, pos)) * (max - min));
  };
  const commit = (v: number) => {
    // Float steps (0.5 dB, 0.01): keep the value tidy.
    const rounded = Math.round(v * 1000) / 1000;
    if (rounded !== value) onChange(rounded);
  };

  const pan = usePanGesture({
    runOnJS: true,
    enabled: !disabled,
    minDistance: 2,
    onActivate: (e) => {
      setActive(true);
      commit(valueAt(e.x, e.y));
    },
    onUpdate: (e) => commit(valueAt(e.x, e.y)),
    onDeactivate: () => setActive(false),
  });
  const tap = useTapGesture({
    runOnJS: true,
    enabled: !disabled,
    maxDuration: 2000,
    onDeactivate: (e) => {
      if (!e.canceled) commit(valueAt(e.x, e.y));
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const pct = max > min ? (clamp(value) - min) / (max - min) : 0;
  const thumb = active ? 18 : 14;
  const offset = pct * length - thumb / 2;

  return (
    <GestureDetector gesture={gesture}>
      <View
        testID={testID}
        style={[vertical ? styles.touchV : styles.touchH, disabled && styles.disabled, style]}
        onLayout={(e) =>
          setLength(vertical ? e.nativeEvent.layout.height : e.nativeEvent.layout.width)
        }
        accessible
        accessibilityLabel={label}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled }}
        accessibilityValue={{ min, max, now: value }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) =>
          commit(clamp(value + (e.nativeEvent.actionName === 'increment' ? step : -step)))
        }>
        <View style={vertical ? styles.trackV : styles.trackH}>
          <View
            style={[
              styles.fill,
              vertical ? { height: `${pct * 100}%`, width: '100%' } : { width: `${pct * 100}%` },
            ]}
          />
        </View>
        <View
          style={[
            styles.thumb,
            { width: thumb, height: thumb, borderRadius: thumb / 2 },
            vertical ? { bottom: offset } : { left: offset },
          ]}
        />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  touchH: { height: 36, justifyContent: 'center' },
  touchV: { width: 36, alignItems: 'center', justifyContent: 'flex-end' },
  trackH: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    overflow: 'hidden',
  },
  trackV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 16,
    right: 16,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  fill: { height: '100%', backgroundColor: colors.primary },
  thumb: { position: 'absolute', backgroundColor: colors.foreground },
  disabled: { opacity: 0.4 },
});
