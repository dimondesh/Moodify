import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import { formatTime } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, spacing, typography } from '@/theme';
import { WaitingSweep } from './WaitingSweep';

/**
 * Seek slider of the full-screen player. Drag or tap anywhere on the track;
 * the preview follows the finger and the seek is committed on release only
 * (one seekVersion bump), like the web's SeekSlider.
 */
export function SeekBar() {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const seekToTime = usePlayerStore((s) => s.seekToTime);
  const [width, setWidth] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);

  const timeAt = (x: number) =>
    width > 0 && duration > 0 ? Math.min(1, Math.max(0, x / width)) * duration : 0;

  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 4,
    onActivate: (e) => setPreview(timeAt(e.x)),
    onUpdate: (e) => setPreview(timeAt(e.x)),
    onDeactivate: (e) => {
      if (!e.canceled && duration > 0) seekToTime(timeAt(e.x));
      setPreview(null);
    },
  });

  // A pan activates only once the finger moves, so a still tap needs its own gesture.
  const tap = useTapGesture({
    runOnJS: true,
    maxDuration: 2000,
    onDeactivate: (e) => {
      if (!e.canceled && duration > 0) seekToTime(timeAt(e.x));
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const shown = preview ?? currentTime;
  const pct = duration > 0 ? Math.min(1, shown / duration) : 0;

  return (
    <View testID="seek-bar">
      <GestureDetector gesture={gesture}>
        <View
          style={styles.touch}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          accessibilityRole="adjustable"
          accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(shown) }}>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${pct * 100}%` }]} />
            <WaitingSweep />
          </View>
          <View
            style={[
              styles.thumb,
              preview !== null && styles.thumbActive,
              { left: pct * width - (preview !== null ? 8 : 6) },
            ]}
          />
        </View>
      </GestureDetector>
      {/* Under the touch area's lower edge: must not swallow taps. */}
      <View style={styles.times} pointerEvents="none">
        <Text style={styles.time}>{formatTime(shown)}</Text>
        <Text style={styles.time}>{formatTime(duration)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // 44 pt to hit, 24 pt in the layout.
  touch: { height: 44, marginVertical: -10, justifyContent: 'center' },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: colors.foreground },
  thumb: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.foreground,
  },
  thumbActive: { width: 16, height: 16, borderRadius: 8 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
  time: { ...typography.caption, color: colors.mutedForeground, fontVariant: ['tabular-nums'] },
});
