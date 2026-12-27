import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { countKey } from '@moodify/shared/lib/listens';
import type { Album, Song } from '@moodify/shared/types';
import { CollectionHeader, collectionMetaStyles } from '@/components/CollectionHeader';
import { CollectionActions, PlayCircle } from '@/components/CollectionActions';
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
import { useTabBarInset } from '@/components/Glass';

const discOf = (song: Song) => song.discNumber ?? 1;

function useAlbumPlay(album: Album | undefined) {
  const playing = usePlayerStore(
    (s) => s.isPlaying && Boolean(album?.songs.some((song) => song._id === s.currentSong?._id)),
  );
  const play = () => {
    if (!album) return;
    const { currentSong, togglePlay, playAlbum } = usePlayerStore.getState();
    if (album.songs.some((song) => song._id === currentSong?._id)) togglePlay();
    else void playAlbum(album.songs, 0, albumPlaybackContext(album));
  };
  return { playing, play };
}

function Header({ album, scrollY }: { album: Album; scrollY: SharedValue<number> }) {
  const { t, i18n } = useTranslation();
  const library = useAlbumInLibrary(album._id);
  const { playing, play } = useAlbumPlay(album);
  const facts = [
    `${album.songs.length} ${t(countKey('tracks', album.songs.length, i18n.language))}`,
    album.releaseYear,
  ].filter(Boolean);

  return (
    <CollectionHeader
      scrollY={scrollY}
      accent={album.coverAccentHex}
      cover={(size) => <Cover images={album.images} size={size} />}
      kind={t(`pages.album.${album.type}`)}
      title={album.title}
      titleTestID="album-title"
      meta={
        <>
          {album.artist.map((artist, index) => (
            <Pressable
              key={artist._id}
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => openArtist(artist._id)}>
              <Text style={collectionMetaStyles.strong}>
                {artist.name}
                {index < album.artist.length - 1 ? ',' : ''}
              </Text>
            </Pressable>
          ))}
          {facts.map((fact) => (
            <Text key={fact} style={collectionMetaStyles.plain}>{`• ${fact}`}</Text>
          ))}
        </>
      }
      actions={
        <CollectionActions
          entityType="album"
          entityId={album._id}
          playing={playing}
          onPlay={play}>
          <IconButton
            testID="album-library"
            icon={library.inLibrary ? icons.checkCircle : icons.addCircle}
            size={32}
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
            size={30}
            label={t('common.share')}
            onPress={() => shareEntity('album', album._id)}
          />
        </CollectionActions>
      }
    />
  );
}

export default function AlbumScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const { id, play } = useLocalSearchParams<{ id: string; play?: string }>();
  const query = useAlbum(id);
  const album = query.data;
  const [scrolled, setScrolled] = useState(false);
  const scrollY = useSharedValue(0);
  const { playing, play: playThis } = useAlbumPlay(album);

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
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
        // The header gradient overflows its cell; clipping would cut it off.
        removeClippedSubviews={false}
        scrollEventThrottle={16}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          scrollY.set(y);
          setScrolled(y > TOP_BAR_REVEAL);
        }}
        ListHeaderComponent={<Header album={album} scrollY={scrollY} />}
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
      <CollectionTopBar
        title={album.title}
        accent={album.coverAccentHex}
        solid={scrolled}
        action={<PlayCircle size={36} playing={playing} onPress={playThis} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingBottom: spacing.xxl },
  row: { paddingLeft: spacing.lg, paddingRight: spacing.sm },
  disc: { ...typography.label, color: colors.mutedForeground, paddingTop: spacing.md },
});
