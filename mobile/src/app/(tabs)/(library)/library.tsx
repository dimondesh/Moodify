import { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { playlistOwnerLabel } from '@moodify/shared/lib/entityDisplay';
import { getArtistNames, normalizeAlbumKind } from '@moodify/shared/lib/format';
import {
  buildLibraryItems,
  filterLibraryItems,
  type EntityTypeFilter,
} from '@moodify/shared/lib/libraryItems';
import type { LibraryItem, Playlist } from '@moodify/shared/types';
import { translate } from '@/lib/i18n';
import { Button } from '@/components/Button';
import { icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MediaCard } from '@/components/MediaCard';
import { MediaRow } from '@/components/MediaRow';
import { Screen } from '@/components/Screen';
import { LoadingState, MessageState } from '@/components/States';
import { useArtists, useLibrarySummary } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES, LIKED_PLAYLIST_IMAGES } from '@/lib/cdn';
import { openAlbum, openArtist, openPlaylist } from '@/lib/navigation';
import { quickCreatePlaylist } from '@/lib/playlists';
import { kvStorage } from '@/lib/storage';
import { useMyPlaylists } from '@/player/hooks';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, radius, spacing, typography } from '@/theme';

const VIEW_KEY = 'moodify-library-view';
const COLUMNS = 3;
// "Downloaded" arrives with offline mode (phase 5).
const FILTERS: { key: EntityTypeFilter; label: string }[] = [
  { key: 'playlists', label: 'common.playlists' },
  { key: 'albums', label: 'common.albums' },
  { key: 'artists', label: 'common.artists' },
];

export default function LibraryScreen() {
  const { t, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const logout = useAuthStore((s) => s.logout);
  const library = useLibrarySummary();
  const myPlaylists = useMyPlaylists();
  const { data: artists = [] } = useArtists();
  const [filter, setFilter] = useState<EntityTypeFilter | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [grid, setGrid] = useState(() => kvStorage.getItem(VIEW_KEY) === 'grid');

  const [creating, setCreating] = useState(false);
  const createPlaylist = async () => {
    setCreating(true);
    const id = await quickCreatePlaylist();
    setCreating(false);
    if (id) openPlaylist(id);
  };

  const items = useMemo(
    () =>
      buildLibraryItems({
        albums: library.data?.albums ?? [],
        playlists: library.data?.playlists ?? [],
        followedArtists: library.data?.followedArtists ?? [],
        myPlaylists: myPlaylists.data ?? [],
        t: translate,
        lang: i18n.language,
        likedImages: LIKED_PLAYLIST_IMAGES,
      }),
    [library.data, myPlaylists.data, i18n.language],
  );
  const shown = filterLibraryItems({
    libraryItems: items,
    downloadedItems: [],
    entityTypeFilter: filter,
    librarySearchQuery: query,
    artists,
    unknownArtistLabel: t('common.unknownArtist'),
  });

  // Same subtitles as the web's getLibraryItemDisplay.
  const subtitle = (item: LibraryItem) => {
    if (item.type === 'artist') return t('sidebar.subtitle.artist');
    if (item.type === 'album') {
      const names = item.artist?.length
        ? getArtistNames(item.artist, artists)
        : t('common.unknownArtist');
      return `${t(`sidebar.subtitle.${normalizeAlbumKind(item.albumType)}`)} • ${names}`;
    }
    if (item.playlistKind === 'LIKED_SONGS') {
      const liked = myPlaylists.data?.find((p: Playlist) => p._id === item._id);
      const count = liked?.songs?.length ?? 0;
      return `${t('sidebar.subtitle.playlist')} • ${count} ${t(
        count !== 1 ? 'sidebar.subtitle.songs' : 'sidebar.subtitle.song',
      )}`;
    }
    return `${t('sidebar.subtitle.playlist')} • ${playlistOwnerLabel(item.owner, t('common.unknownArtist'))}`;
  };

  const open = (item: LibraryItem) => {
    if (item.type === 'album') openAlbum(item._id);
    else if (item.type === 'artist') openArtist(item._id);
    else openPlaylist(item._id);
  };

  const images = (item: LibraryItem) =>
    item.images?.length || item.type !== 'artist' ? item.images : DEFAULT_ARTIST_IMAGES;

  const isPending = library.isPending || myPlaylists.isPending;
  const isError = library.isError || myPlaylists.isError;
  const refetch = () => {
    void library.refetch();
    void myPlaylists.refetch();
  };
  const cardSize = Math.floor((width - spacing.lg * 2 - spacing.md * (COLUMNS - 1)) / COLUMNS);

  return (
    <Screen
      title={t('bottomNav.library')}
      padded={false}
      right={
        <View style={styles.headerButtons}>
          <IconButton
            testID="library-search"
            icon={icons.search}
            active={searching}
            label={t('topbar.searchPlaceholder')}
            onPress={() => {
              setSearching(!searching);
              setQuery('');
            }}
          />
          <IconButton
            testID="library-view"
            icon={grid ? icons.queue : icons.grid}
            label={t(grid ? 'mobile.listView' : 'mobile.gridView')}
            onPress={() => {
              kvStorage.setItem(VIEW_KEY, grid ? 'list' : 'grid');
              setGrid(!grid);
            }}
          />
          <IconButton
            testID="library-create"
            icon={icons.add}
            disabled={creating}
            label={t('sidebar.createPlaylist')}
            onPress={() => void createPlaylist()}
          />
        </View>
      }>
      <ScrollView horizontal style={styles.chipsRow} contentContainerStyle={styles.chips}>
        {FILTERS.map(({ key, label }) => {
          const selected = filter === key;
          return (
            <Pressable
              key={key}
              testID={`filter-${key}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setFilter(selected ? null : key)}
              style={[styles.chip, selected && styles.chipSelected]}>
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{t(label)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {searching ? (
        <TextInput
          autoFocus
          value={query}
          onChangeText={setQuery}
          placeholder={t('topbar.searchPlaceholder')}
          placeholderTextColor={colors.mutedForeground}
          selectionColor={colors.primary}
          autoCorrect={false}
          style={styles.input}
        />
      ) : null}
      {isPending ? (
        <LoadingState />
      ) : (
        <FlatList
          // numColumns cannot change on a mounted list.
          key={grid ? 'grid' : 'list'}
          testID="library-list"
          data={shown}
          numColumns={grid ? COLUMNS : 1}
          columnWrapperStyle={grid ? styles.columns : undefined}
          keyExtractor={(item) => `${item.type}-${item._id}`}
          contentContainerStyle={styles.list}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              tintColor={colors.mutedForeground}
              refreshing={library.isRefetching || myPlaylists.isRefetching}
              onRefresh={refetch}
            />
          }
          renderItem={({ item }) =>
            grid ? (
              <MediaCard
                testID={`library-${item.type}-${item._id}`}
                size={cardSize}
                title={item.title}
                subtitle={subtitle(item)}
                images={images(item)}
                round={item.type === 'artist'}
                onPress={() => open(item)}
              />
            ) : (
              <MediaRow
                testID={`library-${item.type}-${item._id}`}
                title={item.title}
                subtitle={subtitle(item)}
                images={images(item)}
                round={item.type === 'artist'}
                onPress={() => open(item)}
              />
            )
          }
          ListEmptyComponent={
            isError ? (
              <MessageState message={t('errors.loadingFailed')} onRetry={refetch} />
            ) : (
              <MessageState
                message={t(query.trim() ? 'sidebar.noSearchResults' : 'sidebar.emptyLibrary')}
              />
            )
          }
          // Temporary until SettingsPage (3c).
          ListFooterComponent={
            <View style={styles.footer}>
              {__DEV__ ? (
                <Link href="/dev/spike" asChild>
                  <Pressable testID="open-spike" style={styles.devLink}>
                    <Text style={styles.muted}>Audio spike (dev)</Text>
                  </Pressable>
                </Link>
              ) : null}
              <Button
                testID="logout"
                variant="secondary"
                title={t('topbar.logout')}
                onPress={() => void logout()}
              />
            </View>
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerButtons: { flexDirection: 'row' },
  chipsRow: { flexGrow: 0 },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  chip: {
    height: 34,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    backgroundColor: colors.card,
  },
  chipSelected: { backgroundColor: colors.foreground },
  chipText: { ...typography.label, fontSize: 13, color: colors.foreground },
  chipTextSelected: { color: '#000' },
  input: {
    height: 44,
    fontSize: 16,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    color: colors.foreground,
  },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  columns: { gap: spacing.md, marginBottom: spacing.lg },
  muted: { ...typography.body, color: colors.mutedForeground },
  footer: { gap: spacing.lg, marginTop: spacing.xl },
  devLink: { paddingVertical: spacing.sm },
});
