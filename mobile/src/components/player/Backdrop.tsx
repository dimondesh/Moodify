import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { Song } from '@moodify/shared/types';
import { useHeldValue } from '@/hooks/useHeldValue';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { pickImageUrl } from '@/lib/images';
import { colors } from '@/theme';

/** The playing cover melted into the background (lyrics, queue). */
export function Backdrop({ song }: { song?: Song | null }) {
  const accent = useHeldValue(song?.coverAccentHex ?? undefined);
  const uri = song ? pickImageUrl(song.images, 200) : undefined;
  const reducedMotion = useReducedMotion();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Animated.View
        style={[StyleSheet.absoluteFill, !reducedMotion && styles.accent, { backgroundColor: accent || colors.card }]}
      />
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          blurRadius={60}
          transition={600}
        />
      ) : null}
      <View style={[StyleSheet.absoluteFill, styles.shade]} />
    </View>
  );
}

const styles = StyleSheet.create({
  // The colour flows from one track's to the next, as in the player.
  accent: { transitionProperty: 'backgroundColor', transitionDuration: 600 },
  shade: { backgroundColor: 'rgba(0,0,0,0.62)' },
});
