import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import type { Song } from '@moodify/shared/types';
import { Icon, icons } from '@/components/Icon';
import { useOwnedPlaylists } from '@/hooks/queries';
import { useSongLike } from '@/player/hooks';
import { useSongSheetStore } from '@/stores/useSongSheetStore';
import { useNetworkStore } from '@/offline/network';
import { colors } from '@/theme';

/**
 * Save to library, as the web's SaveSongToLibraryControl: ⊕ likes the song,
 * the purple check opens the playlist picker.
 */
export function LikeButton({ song, size = 26 }: { song: Song; size?: number }) {
  const { t } = useTranslation();
  const { isLiked, isPending, toggle } = useSongLike(song._id);
  const { data: owned = [] } = useOwnedPlaylists();
  // Liking needs the server (as on the web).
  const offline = useNetworkStore((s) => s.isOffline);
  const inLibrary =
    isLiked ||
    owned.some((p) => p.type !== 'LIKED_SONGS' && p.songs.some((s) => s._id === song._id));

  // Only the user's own add pops, not data loading or the next song.
  const armedFor = useRef<string | null>(null);
  const scale = useSharedValue(1);
  const ripple = useSharedValue(1);
  useEffect(() => {
    if (!inLibrary || armedFor.current !== song._id) return;
    armedFor.current = null;
    const timing = { duration: 160, reduceMotion: ReduceMotion.System };
    scale.set(withSequence(withTiming(1.3, timing), withTiming(1, timing)));
    ripple.set(0);
    ripple.set(withTiming(1, { duration: 500, reduceMotion: ReduceMotion.System }));
  }, [inLibrary, song._id, scale, ripple]);

  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const rippleStyle = useAnimatedStyle(() => ({
    opacity: 0.5 * (1 - ripple.get()),
    transform: [{ scale: 1 + ripple.get() }],
  }));

  const press = () => {
    if (inLibrary) {
      useSongSheetStore.setState({ song, playlistId: undefined });
      router.push('/add-to-playlist');
    } else {
      armedFor.current = song._id;
      toggle();
    }
  };

  return (
    <Pressable
      testID="like-button"
      accessibilityRole="button"
      accessibilityLabel={t(inLibrary ? 'player.addToPlaylist' : 'player.saveToLibrary')}
      accessibilityState={{ selected: inLibrary, busy: isPending, disabled: offline }}
      disabled={offline}
      hitSlop={10}
      onPress={press}
      style={({ pressed }) => ({ opacity: pressed || isPending || offline ? 0.5 : 1 })}>
      <Animated.View
        pointerEvents="none"
        style={[styles.ripple, { borderRadius: size / 2 }, rippleStyle]}
      />
      <Animated.View style={popStyle}>
        <Icon
          name={inLibrary ? icons.checkCircle : icons.addCircle}
          color={inLibrary ? colors.primary : colors.foreground}
          size={size}
        />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ripple: { ...StyleSheet.absoluteFill, backgroundColor: colors.primary },
});
