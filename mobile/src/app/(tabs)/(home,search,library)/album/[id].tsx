import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Album, Song } from '@moodify/shared/types';
import { CollectionActions } from '@/components/CollectionActions';
import { CollectionTopBar, TOP_BAR_REVEAL } from '@/components/CollectionTopBar';
import { Cover } from '@/components/Cover';
import { DownloadButton } from '@/components/DownloadButton';
import { icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { SongRow } from '@/components/SongRow';
import { LoadingState, MessageState } from '@/components/States';
import { useAlbum, useAlbumInLibrary } from '@/hooks/queries';
import { openArtist, shareEntity } from '@/lib/navigation';
import { albumPlaybackContext } from '@/lib/play';
import { artistNames } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, spacing, typography } from '@/theme';

const discOf = (song: Song) => song.discNumber ?? 1;

function Header({ album }: { album: Album }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const library = useAlbumInLibrary(album._id);
  const playing = usePlayerStore(
    (s) => s.isPlaying && album.songs.some((song) => song._id === s.currentSong?._id),
  );
  const coverSize = Math.min(Math.round(width * 0.62), 300);

  const play = () => {
    const { currentSong, togglePlay, playAlbum } = usePlayerStore.getState();
    if (album.songs.some((song) => song._id === currentSong?._id)) togglePlay();
    else void playAlbum(album.songs, 0, albumPlaybackContext(album));
  };

  const meta = [
    `${album.songs.length} ${t(album.songs.length !== 1 ? 'pages.album.songs' : 'pages.album.song')}`,
    album.releaseYear,
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: insets.top + 52,
          experimental_backgroundImage: `linear-gradient(to bottom, ${album.coverAccentHex || colors.secondary} 0%, ${colors.background} 100%)`,
        },
      ]}>
      <Cover images={album.images} size={coverSize} style={styles.cover} />
      <Text style={styles.kind}>{t(`pages.album.${album.type}`)}</Text>
      <Text testID="album-title" accessibilityRole="header" style={styles.title}>
        {album.title}
      </Text>
      <View style={styles.artists}>
        {album.artist.map((artist, index) => (
          <Pressable
            key={artist._id}
            accessibilityRole="link"
            hitSlop={6}
            onPress={() => openArtist(artist._id)}>
            <Text style={styles.artist}>
              {artist.name}
              {index < album.artist.length - 1 ? ', ' : ''}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.meta}>{meta}</Text>
      <CollectionActions
        entityType="album"
        entityId={album._id}
        playing={playing}
        onPlay={play}>
        <IconButton
          testID="album-library"
          icon={library.inLibrary ? icons.checkCircle : icons.addCircle}
          size={28}
          active={library.inLibrary}
          disabled={library.isPending}
          label={t(
            library.inLibrary
              ? 'pages.album.actions.removeFromLibrary'
              : 'pages.album.actions.addToLibrary',
          )}
          onPress={library.toggle}
        />
        <DownloadButton itemId={album._id} itemType="albums" title={album.title} />
        <IconButton
          testID="album-share"
          icon={icons.share}
          size={26}
          label={t('common.share')}
          onPress={() => shareEntity('album', album._id)}
        />
      </CollectionActions>
    </View>
  );
}

export default function AlbumScreen() {
  const { t } = useTranslation();
  const { id, play } = useLocalSearchParams<{ id: string; play?: string }>();
  const query = useAlbum(id);
  const album = query.data;
  const [scrolled, setScrolled] = useState(false);

  // `?play=<songId>` (track links): start that song once, as the web does.
  useEffect(() => {
    if (!album || !play) return;
    const index = album.songs.findIndex((s) => s._id === play);
    const { currentSong, playAlbum } = usePlayerStore.getState();
    if (index !== -1 && currentSong?._id !== play) {
      void playAlbum(album.songs, index, albumPlaybackContext(album));
    }
    router.setParams({ play: undefined });
  }, [album, play]);

  if (!album) {
    return (
      <View style={styles.screen}>
        {query.isPending ? (
          <LoadingState />
        ) : (
          <MessageState
            title={t('pages.album.notFoundTitle')}
            message={t('pages.album.notFoundDesc')}
            onRetry={() => void query.refetch()}
          />
        )}
        <CollectionTopBar solid={false} />
      </View>
    );
  }

  const multiDisc = new Set(album.songs.map(discOf)).size > 1;
  const albumArtists = artistNames({ artist: album.artist } as Song);

  return (
    <View style={styles.screen}>
      <FlatList
        testID="album-songs"
        data={album.songs}
        keyExtractor={(song) => song._id}
        contentContainerStyle={styles.list}
        scrollEventThrottle={32}
        onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > TOP_BAR_REVEAL)}
        ListHeaderComponent={<Header album={album} />}
        renderItem={({ item, index }) => (
          <View style={styles.row}>
            {multiDisc && (index === 0 || discOf(album.songs[index - 1]) !== discOf(item)) ? (
              <Text style={styles.disc}>{t('pages.album.disc', { n: discOf(item) })}</Text>
            ) : null}
            <SongRow
              song={item}
              showCover={false}
              subtitle={albumArtists}
              onPress={() =>
                void usePlayerStore
                  .getState()
                  .playAlbum(album.songs, index, albumPlaybackContext(album))
              }
            />
          </View>
        )}
      />
      <CollectionTopBar title={album.title} solid={scrolled} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingBottom: spacing.xxl },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  cover: { alignSelf: 'center', marginBottom: spacing.lg },
  kind: { ...typography.caption, color: colors.foreground, opacity: 0.8 },
  title: { ...typography.title, color: colors.foreground, marginVertical: spacing.xs },
  artists: { flexDirection: 'row', flexWrap: 'wrap' },
  artist: { ...typography.label, color: colors.foreground },
  meta: { ...typography.caption, color: colors.mutedForeground, marginTop: 4, marginBottom: spacing.md },
  row: { paddingLeft: spacing.lg, paddingRight: spacing.sm },
  disc: { ...typography.label, color: colors.mutedForeground, paddingTop: spacing.md },
});
