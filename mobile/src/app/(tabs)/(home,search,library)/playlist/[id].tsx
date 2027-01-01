import { useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  getPlaylistDisplayDescription,
  getPlaylistDisplayTitle,
  playlistOwnerLabel,
} from '@moodify/shared/lib/entityDisplay';
import { formatPlaylistTotalDuration } from '@moodify/shared/lib/format';
import { countKey } from '@moodify/shared/lib/listens';
import {
  canEditPlaylistTracks,
  canShowPlaylistLibraryToggle,
  isGeneratedPlaylistType,
  isPlaylistShareable,
  isPlaylistMadeForUser,
  playlistCollaborators,
} from '@moodify/shared/lib/playlistKinds';
import type { Playlist, PlaylistKind } from '@moodify/shared/types';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { CollectionHeader, collectionMetaStyles } from '@/components/CollectionHeader';
import { CollectionActions, PlayCircle } from '@/components/CollectionActions';
import { CollectionTopBar, TOP_BAR_REVEAL } from '@/components/CollectionTopBar';
import { Cover } from '@/components/Cover';
import { DownloadButton } from '@/components/DownloadButton';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { SongRow } from '@/components/SongRow';
import { LoadingState, MessageState } from '@/components/States';
import { usePlaylist, usePlaylistInLibrary } from '@/hooks/queries';
import { DEFAULT_USER_IMAGES, LIKED_PLAYLIST_IMAGES } from '@/lib/cdn';
import { useTranslate } from '@/hooks/useTranslate';
import { pickImageUrl } from '@/lib/images';
import { shareEntity } from '@/lib/navigation';
import { playFromList } from '@/lib/play';
import { deletePlaylist, isPlaylistDenied } from '@/lib/playlists';
import { refreshIfChanged } from '@/offline/useOfflineStore';
import { artistNames } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useMenuSheetStore, type MenuItem } from '@/stores/useMenuSheetStore';
import { colors, spacing, typography } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

const KIND_LABELS: Partial<Record<PlaylistKind, string>> = {
  GENRE_MIX: 'sidebar.subtitle.dailyMix',
  MOOD_MIX: 'sidebar.subtitle.dailyMix',
  LIKED_SONGS: 'sidebar.likedSongs',
  PERSONAL_MIX: 'personalMix.title',
  RADIO: 'radio.type',
  ON_REPEAT: 'sidebar.subtitle.playlist',
  DISCOVER_WEEKLY: 'sidebar.subtitle.playlist',
  ON_REPEAT_REWIND: 'sidebar.subtitle.playlist',
  NEW_RELEASES: 'sidebar.subtitle.playlist',
};

const imagesOf = (playlist: Playlist) =>
  playlist.type === 'LIKED_SONGS' && !playlist.images?.length
    ? LIKED_PLAYLIST_IMAGES
    : playlist.images;

function usePlaylistPage(playlist: Playlist) {
  const { i18n } = useTranslation();
  const translate = useTranslate();
  const userId = useAuthStore((s) => s.user?.id);
  const title = getPlaylistDisplayTitle(playlist, i18n.language, translate);
  const isOwner = Boolean(userId && playlist.owner?._id === userId);
  const editable = isOwner && !playlist.isSystem && playlist.type !== 'LIKED_SONGS';
  // Collaborators change the songs, only the owner changes the playlist itself.
  const canEditTracks = canEditPlaylistTracks(playlist, userId);
  const collaborators = playlistCollaborators(playlist);
  const context = {
    type: 'playlist' as const,
    entityId: playlist._id,
    entityTitle: title,
    supportsSmartShuffle: !isGeneratedPlaylistType(playlist.type),
  };
  return { userId, title, isOwner, editable, canEditTracks, collaborators, context };
}

function usePlaylistPlay(playlist: Playlist) {
  const { context } = usePlaylistPage(playlist);
  const playing = usePlayerStore(
    (s) => s.isPlaying && s.currentPlaybackContext?.entityId === playlist._id,
  );
  const play = () => {
    const { currentPlaybackContext, togglePlay, playAlbum } = usePlayerStore.getState();
    if (currentPlaybackContext?.entityId === playlist._id) togglePlay();
    else void playAlbum(playlist.songs ?? [], 0, context);
  };
  return { playing, play };
}

function Header({ playlist, scrollY }: { playlist: Playlist; scrollY: SharedValue<number> }) {
  const { t } = useTranslation();
  const translate = useTranslate();
  const { userId, title, isOwner, editable, canEditTracks, collaborators, context } =
    usePlaylistPage(playlist);
  const library = usePlaylistInLibrary(playlist._id);
  const { playing, play } = usePlaylistPlay(playlist);
  const songs = playlist.songs ?? [];
  const description = getPlaylistDisplayDescription(playlist, translate);

  const edit = () => router.push({ pathname: '/playlist-form', params: { id: playlist._id } });

  const openPeople = () =>
    router.push({ pathname: '/playlist-collaborators', params: { id: playlist._id } });

  const confirmDelete = () => {
    Alert.alert(t('pages.playlist.deleteDialog.title'), t('pages.playlist.deleteDialog.description'), [
      { text: t('pages.playlist.deleteDialog.cancel'), style: 'cancel' },
      {
        text: t('pages.playlist.deleteDialog.delete'),
        style: 'destructive',
        onPress: () =>
          void deletePlaylist(playlist._id, () =>
            router.canGoBack() ? router.back() : router.replace('/'),
          ),
      },
    ]);
  };

  const menu: MenuItem[] = [
    ...(isPlaylistShareable(playlist)
      ? [
          {
            icon: icons.share,
            label: t('albumPage.options.share'),
            run: () => shareEntity('playlist', playlist._id),
          },
        ]
      : []),
    ...(editable && playlist.type === 'USER_CREATED'
      ? [{ icon: icons.follow, label: t('pages.playlist.collab.invite'), run: openPeople }]
      : canEditTracks
        ? [{ icon: icons.jam, label: t('pages.playlist.collab.title'), run: openPeople }]
        : []),
    ...(editable
      ? [
          { icon: icons.edit, label: t('pages.playlist.actions.edit'), run: edit },
          {
            icon: icons.remove,
            label: t('pages.playlist.actions.delete'),
            run: confirmDelete,
            destructive: true,
          },
        ]
      : []),
  ];

  const openMenu = () => {
    useMenuSheetStore.setState({ images: imagesOf(playlist), title, items: menu });
    router.push('/menu');
  };

  return (
    <CollectionHeader
      scrollY={scrollY}
      accent={playlist.coverAccentHex}
      cover={(size) => {
        const cover = <Cover images={imagesOf(playlist)} size={size} />;
        return editable ? (
          <Pressable
            testID="playlist-cover"
            accessibilityRole="button"
            accessibilityLabel={t('pages.playlist.actions.edit')}
            onPress={edit}>
            {cover}
          </Pressable>
        ) : (
          cover
        );
      }}
      kind={
        isPlaylistMadeForUser(playlist, userId)
          ? t('homepage.madeForYou')
          : t(KIND_LABELS[playlist.type ?? 'USER_CREATED'] ?? 'pages.playlist.type')
      }
      title={title}
      titleTestID="playlist-title"
      description={description}
      meta={
        <>
          {isOwner && !playlist.isPublic && playlist.type !== 'LIKED_SONGS' ? (
            <Icon name={icons.lock} size={13} color={colors.foreground} />
          ) : null}
          {playlist.owner == null ? (
            // System playlists are signed "Moodify Music": the app's logo.
            <Image
              source={require('../../../../../assets/images/Moodify-transparent.svg')}
              style={styles.logo}
            />
          ) : playlist.owner.fullName ? (
            <Image
              source={{
                uri: pickImageUrl(
                  playlist.owner.images?.length ? playlist.owner.images : DEFAULT_USER_IMAGES,
                  64,
                ),
              }}
              style={styles.avatar}
            />
          ) : null}
          <Text numberOfLines={1} style={collectionMetaStyles.strong}>
            {playlistOwnerLabel(playlist.owner, t('common.unknownArtist'))}
          </Text>
          {collaborators.length > 0 ? (
            <Pressable
              testID="playlist-people"
              accessibilityRole="button"
              accessibilityLabel={t('pages.playlist.collab.title')}
              hitSlop={12}
              onPress={openPeople}
              style={styles.people}>
              {collaborators.slice(0, 4).map((person, index) => (
                <View key={person._id} style={index > 0 && styles.overlap}>
                  <Avatar images={person.images} size={20} />
                </View>
              ))}
              {collaborators.length > 4 ? (
                <Text style={[collectionMetaStyles.strong, styles.morePeople]}>
                  +{collaborators.length - 4}
                </Text>
              ) : null}
            </Pressable>
          ) : null}
        </>
      }
      actions={
        <CollectionActions
          entityType="playlist"
          entityId={playlist._id}
          supportsSmartShuffle={context.supportsSmartShuffle}
          empty={songs.length === 0}
          playing={playing}
          onPlay={play}>
          {canShowPlaylistLibraryToggle(playlist, userId) ? (
            <IconButton
              testID="playlist-library"
              icon={library.inLibrary ? icons.checkCircle : icons.addCircle}
              size={32}
              active={library.inLibrary}
              disabled={library.isPending}
              label={t(
                library.inLibrary
                  ? 'pages.playlist.actions.removeFromLibrary'
                  : 'pages.playlist.actions.addToLibrary',
              )}
              onPress={library.toggle}
            />
          ) : null}
          {songs.length > 0 ? (
            <DownloadButton itemId={playlist._id} itemType="playlists" title={title} />
          ) : null}
          {menu.length > 0 ? (
            <IconButton
              testID="playlist-more"
              icon={icons.more}
              size={32}
              label={t('pages.playlist.actions.moreActions')}
              onPress={openMenu}
            />
          ) : null}
        </CollectionActions>
      }
    />
  );
}

function PlaylistContent({ playlist }: { playlist: Playlist }) {
  const tabBar = useTabBarInset();
  const { t, i18n } = useTranslation();
  const { userId, title, canEditTracks, collaborators, context } = usePlaylistPage(playlist);
  const mixId = userId && isGeneratedPlaylistType(playlist.type) ? playlist._id : undefined;
  const translate = useTranslate();
  const [scrolled, setScrolled] = useState(false);
  const scrollY = useSharedValue(0);
  const { playing, play } = usePlaylistPlay(playlist);
  const songs = playlist.songs ?? [];
  const summary = [
    `${songs.length} ${t(countKey('tracks', songs.length, i18n.language))}`,
    formatPlaylistTotalDuration(
      songs.reduce((total, song) => total + song.duration, 0),
      translate,
    ),
    (playlist.likes ?? 0) > 0 ? `${playlist.likes} ${t('pages.playlist.saved')}` : '',
  ]
    .filter(Boolean)
    .join(' • ');

  // Edited since it was downloaded: bring the download up to date.
  useEffect(() => refreshIfChanged(playlist), [playlist]);

  return (
    <>
      <FlatList
        testID="playlist-songs"
        data={songs}
        // A playlist may hold a track twice.
        keyExtractor={(song, index) => `${song._id}-${index}`}
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
        // The header gradient overflows its cell; clipping would cut it off.
        removeClippedSubviews={false}
        scrollEventThrottle={16}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          scrollY.set(y);
          setScrolled(y > TOP_BAR_REVEAL);
        }}
        ListHeaderComponent={<Header playlist={playlist} scrollY={scrollY} />}
        renderItem={({ item, index }) => (
          <View style={styles.row}>
            <SongRow
              song={item}
              subtitle={
                collaborators.length > 0 && item.addedBy
                  ? `${artistNames(item)} • ${item.addedBy.fullName}`
                  : undefined
              }
              playlistId={canEditTracks ? playlist._id : undefined}
              mixId={mixId}
              onPress={() => playFromList(songs, index, context)}
            />
          </View>
        )}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {t(playlist.type === 'LIKED_SONGS' ? 'pages.likedSongs.empty' : 'mobile.playlistEmpty')}
          </Text>
        }
        ListFooterComponent={
          <View style={styles.footer}>
            {songs.length > 0 ? <Text style={styles.summary}>{summary}</Text> : null}
            {canEditTracks ? (
              <Button
                testID="playlist-add-songs"
                variant="secondary"
                title={t('pages.playlist.actions.addSong')}
                onPress={() =>
                  router.push({ pathname: '/playlist-add-songs', params: { id: playlist._id } })
                }
              />
            ) : null}
          </View>
        }
      />
      <CollectionTopBar
        title={title}
        accent={playlist.coverAccentHex}
        solid={scrolled}
        action={
          songs.length > 0 ? <PlayCircle size={36} playing={playing} onPress={play} /> : null
        }
      />
    </>
  );
}

export default function PlaylistScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = usePlaylist(id);

  return (
    <View style={styles.screen}>
      {query.data && !isPlaylistDenied(query.error) ? (
        <PlaylistContent playlist={query.data} />
      ) : (
        <>
          {query.isPending ? (
            <LoadingState />
          ) : (
            <MessageState
              title={t('pages.playlist.notFoundTitle')}
              message={t('pages.playlist.notFoundDesc')}
              onRetry={() => void query.refetch()}
            />
          )}
          <CollectionTopBar solid={false} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingBottom: spacing.xxl },
  avatar: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.muted },
  logo: { width: 18, height: 18 },
  people: { flexDirection: 'row', alignItems: 'center' },
  overlap: { marginLeft: -6 },
  morePeople: { marginLeft: 4 },
  row: { paddingLeft: spacing.lg, paddingRight: spacing.sm },
  empty: { ...typography.body, color: colors.mutedForeground, textAlign: 'center', padding: spacing.xl },
  footer: { alignItems: 'center', paddingTop: spacing.lg, gap: spacing.lg },
  summary: { ...typography.caption, color: colors.mutedForeground },
});
