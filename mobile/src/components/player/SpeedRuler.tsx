import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { inferPlaybackRatePreset, PLAYBACK_RATE_PRESETS } from '@moodify/shared/lib/playbackRate';
import { tap as haptic } from '@/lib/haptics';
import { selectPlaybackRate, useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { colors, radius, spacing, typography } from '@/theme';

// Same range and step as the settings screen, in hundredths to avoid float drift.
const MIN = 50;
const MAX = 150;
const STEP = 5;
const TICKS = Array.from({ length: (MAX - MIN) / STEP + 1 }, (_, i) => MIN + i * STEP);

const PRESETS = [
  { rate: PLAYBACK_RATE_PRESETS.slowed, label: 'settings.playbackPresetSlowed' },
  { rate: PLAYBACK_RATE_PRESETS.normal, label: 'settings.playbackPresetNormal' },
  { rate: PLAYBACK_RATE_PRESETS.spedUp, label: 'settings.playbackPresetSpedUp' },
];

function setRate(hundredths: number) {
  const s = useAudioSettingsStore.getState();
  const rate = Math.min(MAX, Math.max(MIN, hundredths)) / 100;
  if (rate === selectPlaybackRate(s)) return;
  haptic();
  // A preset's own value keeps the preset selected in the settings.
  const preset = inferPlaybackRatePreset(rate);
  if (preset === 'custom') s.setPlaybackRate(rate);
  else s.setPlaybackRatePreset(preset);
  s.setPlaybackRateEnabled(rate !== 1);
}

const SETTLE = { duration: 220, easing: Easing.out(Easing.cubic) };
const TICK_COLOR = 'rgba(255,255,255,0.25)';
const PRESET_COLOR = 'rgba(255,255,255,0.1)';

/** One tick, shaped by where the marker is right now, so it sweeps between speeds. */
function Tick({ tick, position }: { tick: number; position: SharedValue<number> }) {
  const base = tick === 100 || tick % 25 === 0 ? 20 : 12;
  const style = useAnimatedStyle(() => {
    const at = position.value;
    // 1 under the marker, fading out over one step.
    const near = Math.max(0, 1 - Math.abs(tick - at) / STEP);
    // Lit from 1× to the marker.
    const past = tick >= 100 ? at - tick : tick - at;
    const side = tick >= 100 ? at >= 100 : at <= 100;
    const lit = tick === 100 ? 1 : side ? Math.min(1, Math.max(0, 1 + past / STEP)) : 0;
    const color = interpolateColor(lit, [0, 1], [TICK_COLOR, colors.primary]);
    return {
      width: interpolate(near, [0, 1], [2, 4]),
      height: interpolate(near, [0, 1], [base, 32]),
      backgroundColor: interpolateColor(near, [0, 1], [color, colors.foreground]),
    };
  });
  return <Animated.View style={[styles.tick, style]} />;
}

/** Playback speed: a tick ruler (drag or tap) with the presets under it. */
export function SpeedRuler() {
  const { t } = useTranslation();
  const rate = useAudioSettingsStore(selectPlaybackRate);
  const current = Math.round(rate * 100);
  const [width, setWidth] = useState(0);
  // Reduce Motion makes it jump (ReducedMotionConfig in the root layout).
  const position = useSharedValue(current);

  // Each tick owns an equal slice of the width.
  const pick = (x: number) => {
    if (width <= 0) return;
    const index = Math.floor((x / width) * TICKS.length);
    setRate(TICKS[Math.min(TICKS.length - 1, Math.max(0, index))]);
  };
  // The drag runs on the UI thread: the marker stays under the finger however
  // busy JS is, and only a change of step crosses over.
  const dragging = useSharedValue(false);
  const step = useSharedValue(current);
  const follow = (x: number) => {
    'worklet';
    if (width <= 0) return;
    const index = Math.min(TICKS.length - 1, Math.max(0, (x / width) * TICKS.length - 0.5));
    position.set(MIN + index * STEP);
    const next = MIN + Math.round(index) * STEP;
    if (next !== step.get()) {
      step.set(next);
      scheduleOnRN(setRate, next);
    }
  };
  const pan = usePanGesture({
    // Horizontal only: vertical drags still scroll the player.
    activeOffsetX: [-4, 4],
    failOffsetY: [-10, 10],
    onActivate: (e) => {
      'worklet';
      dragging.set(true);
      step.set(Math.round(position.get() / STEP) * STEP);
      follow(e.x);
    },
    onUpdate: (e) => {
      'worklet';
      follow(e.x);
    },
    onDeactivate: () => {
      'worklet';
      dragging.set(false);
      position.set(withTiming(step.get(), SETTLE));
    },
  });
  const press = useTapGesture({
    runOnJS: true,
    onDeactivate: (e) => {
      if (!e.canceled) pick(e.x);
    },
  });
  // Taps, presets and the settings screen glide there; a drag drives the marker itself.
  useEffect(() => {
    if (!dragging.get()) position.set(withTiming(current, SETTLE));
  }, [current, dragging, position]);
  const gesture = useCompetingGestures(pan, press);

  return (
    <View style={styles.root}>
      <GestureDetector gesture={gesture}>
        <View
          testID="player-speed-ruler"
          style={styles.ruler}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t('settings.playbackSpeed')}
          accessibilityValue={{ text: `${rate.toFixed(2)}×` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) =>
            setRate(current + (e.nativeEvent.actionName === 'increment' ? STEP : -STEP))
          }>
          {TICKS.map((tick) => (
            <View key={tick} style={styles.slot}>
              <Tick tick={tick} position={position} />
            </View>
          ))}
        </View>
      </GestureDetector>
      <View style={styles.presets}>
        {PRESETS.map((p) => {
          const active = current === Math.round(p.rate * 100);
          return (
            <Pressable
              key={p.label}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setRate(Math.round(p.rate * 100))}
              style={({ pressed }) => [styles.presetSlot, pressed && styles.pressed]}>
              <Animated.View
                style={[styles.preset, { backgroundColor: active ? colors.primary : PRESET_COLOR }]}>
                <Text numberOfLines={1} style={styles.presetText}>
                  {t(p.label)}
                </Text>
              </Animated.View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingTop: spacing.md, gap: spacing.sm },
  ruler: { flexDirection: 'row', height: 36 },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tick: { borderRadius: 2 },
  presets: { flexDirection: 'row', gap: spacing.sm },
  presetSlot: { flex: 1 },
  preset: {
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    transitionProperty: 'backgroundColor',
    transitionDuration: 260,
  },
  pressed: { opacity: 0.5 },
  presetText: { ...typography.label, fontSize: 13, color: colors.foreground },
});
