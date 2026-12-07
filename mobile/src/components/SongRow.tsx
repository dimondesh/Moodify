import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Song } from '@moodify/shared/types';
import { artistNames } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';

/** Song list row; the playing song is highlighted. Phase 3 builds the full list item on it. */
export function SongRow({ song, onPress }: { song: Song; onPress: () => void }) {
  const isCurrent = usePlayerStore((s) => s.currentSong?._id === song._id);
  return (
    <Pressable
      testID={`song-${song._id}`}
      accessibilityRole="button"
      accessibilityLabel={`${song.title}, ${artistNames(song)}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <Cover images={song.images} size={48} rounded={radius.sm} />
      <View style={styles.text}>
        <Text numberOfLines={1} style={[styles.title, isCurrent && styles.current]}>
          {song.title}
        </Text>
        <Text numberOfLines={1} style={styles.artist}>
          {artistNames(song)}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  pressed: { opacity: 0.6 },
  text: { flex: 1, minWidth: 0 },
  title: { ...typography.body, color: colors.foreground },
  current: { color: colors.primary },
  artist: { ...typography.caption, color: colors.mutedForeground, marginTop: 2 },
});
