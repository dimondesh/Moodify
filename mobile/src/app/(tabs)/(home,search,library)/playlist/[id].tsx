import { useEffect, useState } from 'react';
import {
  ActionSheetIOS,
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getPlaylistDisplayDescription,
  getPlaylistDisplayTitle,
  playlistOwnerLabel,
} from '@moodify/shared/lib/entityDisplay';
import { formatPlaylistTotalDuration } from '@moodify/shared/lib/format';
import {
  canShowPlaylistLibraryToggle,
  isGeneratedPlaylistType,
  isPlaylistMadeForUser,
} from '@moodify/shared/lib/playlistKinds';
import type { Playlist, PlaylistKind } from '@moodify/shared/types';
import { Button } from '@/components/Button';
import { CollectionActions } from '@/components/CollectionActions';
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
import { deletePlaylist } from '@/lib/playlists';
import { refreshIfChanged } from '@/offline/useOfflineStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, spacing, typography } from '@/theme';

const KIND_LABELS: Partial<Record<PlaylistKind, string>> = {
  GENRE_MIX: 'sidebar.subtitle.dailyMix',
  MOOD_MIX: 'sidebar.subtitle.dailyMix',
  LIKED_SONGS: 'sidebar.likedSongs',
  PERSONAL_MIX: 'personalMix.title',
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
  const context = {
    type: 'playlist' as const,
    entityId: playlist._id,
    entityTitle: title,
    supportsSmartShuffle: !isGeneratedPlaylistType(playlist.type),
  };
  return { userId, title, isOwner, editable, context };
}

function Header({ playlist }: { playlist: Playlist }) {
  const { t } = useTranslation();
  const translate = useTranslate();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { userId, title, isOwner, editable, context } = usePlaylistPage(playlist);
  const library = usePlaylistInLibrary(playlist._id);
  const songs = playlist.songs ?? [];
  const playing = usePlayerStore(
    (s) => s.isPlaying && s.currentPlaybackContext?.entityId === playlist._id,
  );
  const coverSize = Math.min(Math.round(width * 0.62), 300);
  const description = getPlaylistDisplayDescription(playlist, translate);

  const meta = [
    `${songs.length} ${t(songs.length !== 1 ? 'pages.playlist.songs' : 'pages.playlist.song')}`,
    formatPlaylistTotalDuration(
      songs.reduce((total, song) => total + song.duration, 0),
      translate,
    ),
    (playlist.likes ?? 0) > 0 ? `${playlist.likes} ${t('pages.playlist.saved')}` : '',
  ]
    .filter(Boolean)
    .join(' • ');

  const play = () => {
    const { currentPlaybackContext, togglePlay, playAlbum } = usePlayerStore.getState();
    if (currentPlaybackContext?.entityId === playlist._id) togglePlay();
    else void playAlbum(songs, 0, context);
  };

  const edit = () => router.push({ pathname: '/playlist-form', params: { id: playlist._id } });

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

  const menu = [
    ...(playlist.isPublic
      ? [{ label: t('albumPage.options.share'), run: () => shareEntity('playlist', playlist._id) }]
      : []),
    ...(editable
      ? [
          { label: t('pages.playlist.actions.edit'), run: edit },
          { label: t('pages.playlist.actions.delete'), run: confirmDelete, destructive: true },
        ]
      : []),
  ];

  const openMenu = () => {
    const destructive = menu.findIndex((item) => 'destructive' in item);
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title,
          options: [...menu.map((item) => item.label), t('mobile.cancel')],
          cancelButtonIndex: menu.length,
          destructiveButtonIndex: destructive < 0 ? undefined : destructive,
          userInterfaceStyle: 'dark',
        },
        (index) => menu[index]?.run(),
      );
    } else {
      // Android alerts take three buttons: the menu has at most that many.
      Alert.alert(title, undefined, menu.map((item) => ({ text: item.label, onPress: item.run })), {
        cancelable: true,
      });
    }
  };

  const cover = <Cover images={imagesOf(playlist)} size={coverSize} style={styles.cover} />;

  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: insets.top + 52,
          experimental_backgroundImage: `linear-gradient(to bottom, ${playlist.coverAccentHex || colors.secondary} 0%, ${colors.background} 100%)`,
        },
      ]}>
      {editable ? (
        <Pressable
          testID="playlist-cover"
          accessibilityRole="button"
          accessibilityLabel={t('pages.playlist.actions.edit')}
          onPress={edit}>
          {cover}
        </Pressable>
      ) : (
        cover
      )}
      <Text style={styles.kind}>
        {isPlaylistMadeForUser(playlist, userId)
          ? t('homepage.madeForYou')
          : t(KIND_LABELS[playlist.type ?? 'USER_CREATED'] ?? 'pages.playlist.type')}
      </Text>
      <Text testID="playlist-title" accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {description ? <Text style={styles.description}>{description}</Text> : null}
      <View style={styles.owner}>
        {isOwner && playlist.type !== 'LIKED_SONGS' ? (
          <Icon name={playlist.isPublic ? icons.globe : icons.lock} size={14} color={colors.foreground} />
        ) : null}
        {playlist.owner?.fullName ? (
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
        <Text numberOfLines={1} style={styles.ownerName}>
          {playlistOwnerLabel(playlist.owner, t('common.unknownArtist'))}
        </Text>
      </View>
      <Text style={styles.meta}>{meta}</Text>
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
            size={28}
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
            size={26}
            label={t('pages.playlist.actions.moreActions')}
            onPress={openMenu}
          />
        ) : null}
      </CollectionActions>
    </View>
  );
}

function PlaylistContent({ playlist }: { playlist: Playlist }) {
  const { t } = useTranslation();
  const { title, editable, context } = usePlaylistPage(playlist);
  const [scrolled, setScrolled] = useState(false);
  const songs = playlist.songs ?? [];

  // Edited since it was downloaded: bring the download up to date.
  useEffect(() => refreshIfChanged(playlist), [playlist]);

  return (
    <>
      <FlatList
        testID="playlist-songs"
        data={songs}
        // A playlist may hold a track twice.
        keyExtractor={(song, index) => `${song._id}-${index}`}
        contentContainerStyle={styles.list}
        scrollEventThrottle={32}
        onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > TOP_BAR_REVEAL)}
        ListHeaderComponent={<Header playlist={playlist} />}
        renderItem={({ item, index }) => (
          <View style={styles.row}>
            <SongRow
              song={item}
              playlistId={editable ? playlist._id : undefined}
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
          editable ? (
            <View style={styles.footer}>
              <Button
                testID="playlist-add-songs"
                variant="secondary"
                title={t('pages.playlist.actions.addSong')}
                onPress={() =>
                  router.push({ pathname: '/playlist-add-songs', params: { id: playlist._id } })
                }
              />
            </View>
          ) : undefined
        }
      />
      <CollectionTopBar title={title} solid={scrolled} />
    </>
  );
}

export default function PlaylistScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = usePlaylist(id);

  return (
    <View style={styles.screen}>
      {query.data ? (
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
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  cover: { alignSelf: 'center', marginBottom: spacing.lg },
  kind: { ...typography.caption, color: colors.foreground, opacity: 0.8 },
  title: { ...typography.title, color: colors.foreground, marginVertical: spacing.xs },
  description: { ...typography.body, color: colors.mutedForeground, marginBottom: spacing.xs },
  owner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  avatar: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.muted },
  ownerName: { ...typography.label, color: colors.foreground, flexShrink: 1 },
  meta: { ...typography.caption, color: colors.mutedForeground, marginTop: 4, marginBottom: spacing.md },
  row: { paddingLeft: spacing.lg, paddingRight: spacing.sm },
  empty: { ...typography.body, color: colors.mutedForeground, textAlign: 'center', padding: spacing.xl },
  footer: { alignItems: 'center', paddingTop: spacing.xl },
});
