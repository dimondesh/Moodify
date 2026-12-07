import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Song } from '@moodify/shared/types';
import { artistNames } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { openSongOptions } from '@/stores/useSongSheetStore';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';
import { Icon, icons } from './Icon';
import { IconButton } from './IconButton';

/**
 * Song list row (web: SongListRow, mobile layout): the current song is
 * highlighted, ⋯ and long press open the options sheet.
 */
export function SongRow({
  song,
  onPress,
  subtitle,
  showCover = true,
  index,
  right,
  playlistId,
}: {
  song: Song;
  onPress: () => void;
  /** Defaults to the artist names. */
  subtitle?: string;
  /** Album pages hide the cover, like the web. */
  showCover?: boolean;
  /** Ranked lists number their rows. */
  index?: number;
  /** Extra control before ⋯. */
  right?: ReactNode;
  /** The editable playlist this row belongs to. */
  playlistId?: string;
}) {
  const { t } = useTranslation();
  const isCurrent = usePlayerStore((s) => s.currentSong?._id === song._id);
  const isPlaying = usePlayerStore((s) => s.isPlaying && s.currentSong?._id === song._id);
  const line = subtitle ?? artistNames(song);
  return (
    <View style={styles.row}>
      <Pressable
        testID={`song-${song._id}`}
        accessibilityRole="button"
        accessibilityLabel={`${song.title}, ${line}`}
        onPress={onPress}
        onLongPress={() => openSongOptions(song, playlistId)}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}>
        {index !== undefined ? <Text style={styles.index}>{index}</Text> : null}
        {showCover ? <Cover images={song.images} size={48} rounded={radius.sm} /> : null}
        <View style={styles.text}>
          <View style={styles.line}>
            {isPlaying ? <Icon name={icons.instrumental} size={14} color={colors.primary} /> : null}
            <Text numberOfLines={1} style={[styles.title, isCurrent && styles.current]}>
              {song.title}
            </Text>
          </View>
          <View style={styles.line}>
            {song.explicit ? (
              <Text accessibilityLabel={t('common.explicit')} style={styles.explicit}>
                E
              </Text>
            ) : null}
            <Text numberOfLines={1} style={styles.artist}>
              {line}
            </Text>
          </View>
        </View>
      </Pressable>
      {right}
      <IconButton
        testID={`song-more-${song._id}`}
        icon={icons.more}
        size={20}
        color={colors.mutedForeground}
        label={t('mobile.more')}
        onPress={() => openSongOptions(song, playlistId)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  pressed: { opacity: 0.6 },
  index: { ...typography.caption, color: colors.mutedForeground, minWidth: 20, textAlign: 'center' },
  text: { flex: 1, minWidth: 0, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { ...typography.body, color: colors.foreground, flexShrink: 1 },
  current: { color: colors.primary },
  artist: { ...typography.caption, color: colors.mutedForeground, flexShrink: 1 },
  explicit: {
    fontSize: 10,
    fontWeight: '700',
    color: '#000',
    backgroundColor: '#71717a',
    borderRadius: 2,
    overflow: 'hidden',
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
});
