import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { getArtistNames } from '@moodify/shared/lib/format';
import type { Artist, Song } from '@moodify/shared/types';
import { useGridCardSize } from '@/components/EntityGrid';
import { Icon, icons } from '@/components/Icon';
import { MediaCard } from '@/components/MediaCard';
import { StackHeader } from '@/components/StackHeader';
import { MessageState } from '@/components/States';
import { useArtists } from '@/hooks/queries';
import { openAlbum } from '@/lib/navigation';
import { playFromList } from '@/lib/play';
import { usePlayerStore } from '@/player/usePlayerStore';
import { usePageDataStore } from '@/stores/usePageDataStore';
import { openSongOptions } from '@/stores/useSongSheetStore';
import { colors, spacing } from '@/theme';
import { LIQUID_GLASS, useTabBarInset } from '@/components/Glass';

/** Card opens the album, the round button plays — as on the web. */
function SongCard({
  songs,
  index,
  size,
  artists,
}: {
  songs: Song[];
  index: number;
  size: number;
  artists: Artist[];
}) {
  const { t } = useTranslation();
  const song = songs[index];
  const playing = usePlayerStore((s) => s.isPlaying && s.currentSong?._id === song._id);
  return (
    <View>
      <MediaCard
        testID={`song-card-${song._id}`}
        size={size}
        title={song.title || t('common.noTitle')}
        subtitle={getArtistNames(song.artist, artists)}
        images={song.images}
        onPress={() => (song.albumId ? openAlbum(song.albumId) : openSongOptions(song))}
      />
      <Pressable
        testID={`song-play-${song._id}`}
        accessibilityRole="button"
        accessibilityLabel={`${t(playing ? 'mobile.pause' : 'mobile.play')}: ${song.title}`}
        onPress={() => playFromList(songs, index)}
        style={({ pressed }) => [styles.play, { top: size - 48 }, pressed && styles.pressed]}>
        <Icon name={playing ? icons.pause : icons.play} color={LIQUID_GLASS ? colors.primaryForeground : '#000'} size={18} />
      </Pressable>
    </View>
  );
}

export default function AllSongsScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const { key } = useLocalSearchParams<{ key?: string }>();
  const page = usePageDataStore((s) => s.pages[key ?? '']);
  const { data: artists = [] } = useArtists();
  const size = useGridCardSize();
  const songs = page?.songs ?? [];

  return (
    <View style={styles.screen}>
      <StackHeader title={page?.title ?? t('searchpage.songs')} />
      <FlatList
        testID="all-songs"
        data={songs}
        numColumns={2}
        keyExtractor={(song, index) => `${song._id}-${index}`}
        columnWrapperStyle={styles.columns}
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
        renderItem={({ index }) => (
          <SongCard songs={songs} index={index} size={size} artists={artists} />
        )}
        ListEmptyComponent={<MessageState message={t('common.songsNotFound')} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { flexGrow: 1, padding: spacing.lg, paddingBottom: spacing.xxl },
  columns: { gap: spacing.md, marginBottom: spacing.lg },
  play: {
    position: 'absolute',
    right: spacing.sm,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: LIQUID_GLASS ? colors.primary : colors.foreground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
});
