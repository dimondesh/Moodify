import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { Song } from '@moodify/shared/types';
import { useHeldValue } from '@/hooks/useHeldValue';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors } from '@/theme';

/** The colour of the playing cover, as behind the player. */
export function Backdrop({ song }: { song?: Song | null }) {
  const accent = useHeldValue(song?.coverAccentHex ?? undefined);
  const reducedMotion = useReducedMotion();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Animated.View
        style={[StyleSheet.absoluteFill, !reducedMotion && styles.accent, { backgroundColor: accent || colors.card }]}
      />
      <View style={[StyleSheet.absoluteFill, styles.shade]} />
    </View>
  );
}

const styles = StyleSheet.create({
  // The colour flows from one track's to the next, as in the player.
  accent: { transitionProperty: 'backgroundColor', transitionDuration: 600 },
  shade: { backgroundColor: 'rgba(0,0,0,0.55)' },
});
