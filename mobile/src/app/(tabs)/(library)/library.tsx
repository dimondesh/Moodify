import { useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { playlistOwnerLabel } from '@moodify/shared/lib/entityDisplay';
import { getArtistNames, normalizeAlbumKind } from '@moodify/shared/lib/format';
import {
  buildLibraryItems,
  filterLibraryItems,
  transformDownloadedItems,
  type EntityTypeFilter,
} from '@moodify/shared/lib/libraryItems';
import type { LibraryItem, Playlist } from '@moodify/shared/types';
import { useTranslate } from '@/hooks/useTranslate';
import { HeaderSearch } from '@/components/HeaderSearch';
import { Icon, icons } from '@/components/Icon';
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
import { useNetworkStore } from '@/offline/network';
import { useOfflineStore } from '@/offline/useOfflineStore';
import { useMyPlaylists } from '@/player/hooks';
import { colors, spacing, typography } from '@/theme';
import { Glass, glassStyles, useTabBarInset } from '@/components/Glass';

const VIEW_KEY = 'moodify-library-view';
const COLUMNS = 3;
const FILTERS: { key: EntityTypeFilter; label: string }[] = [
  { key: 'playlists', label: 'common.playlists' },
  { key: 'albums', label: 'common.albums' },
  { key: 'artists', label: 'common.artists' },
  { key: 'downloaded', label: 'common.downloaded' },
];

export default function LibraryScreen() {
  const tabBar = useTabBarInset();
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const { width } = useWindowDimensions();
  const library = useLibrarySummary();
  const myPlaylists = useMyPlaylists();
  const { data: artists = [] } = useArtists();
  const [chosen, setFilter] = useState<EntityTypeFilter | null>(null);
  // Offline only the downloads can be opened; back online the choice returns.
  const offline = useNetworkStore((s) => s.isOffline);
  const filter = offline ? 'downloaded' : chosen;
  const downloadedIds = useOfflineStore((s) => s.downloadedItemIds);
  const stored = useOfflineStore((s) => s.items);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const searchButton = useRef<ComponentRef<typeof View>>(null);
  const searchProgress = useSharedValue(0);
  const [searchOrigin, setSearchOrigin] = useState(0);
  const searchButtonStyle = useAnimatedStyle(() => ({ opacity: searchProgress.get() > 0 ? 0 : 1 }));
  const openSearch = () =>
    searchButton.current?.measureInWindow((x) => {
      // The title row starts after the header padding.
      setSearchOrigin(x - spacing.lg);
      setSearching(true);
    });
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
    [library.data, myPlaylists.data, translate, i18n.language],
  );
  const downloaded = useMemo(
    () => transformDownloadedItems(stored as unknown as Playlist[], translate, i18n.language),
    [stored, translate, i18n.language],
  );
  const shown = filterLibraryItems({
    libraryItems: items,
    downloadedItems: downloaded,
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

  // The downloaded list needs no server.
  const fromDisk = filter === 'downloaded';
  const isPending = !fromDisk && (library.isPending || myPlaylists.isPending);
  const isError = !fromDisk && (library.isError || myPlaylists.isError);
  const refetch = () => Promise.all([library.refetch(), myPlaylists.refetch()]);
  const cardSize = Math.floor((width - spacing.lg * 2 - spacing.md * (COLUMNS - 1)) / COLUMNS);

  return (
    <Screen
      title={t('bottomNav.library')}
      padded={false}
      overlay={
        searching
          ? {
              progress: searchProgress,
              node: (
                <HeaderSearch
                  origin={searchOrigin}
                  progress={searchProgress}
                  value={query}
                  onChangeText={setQuery}
                  onClosed={() => {
                    setSearching(false);
                    setQuery('');
                  }}
                />
              ),
            }
          : undefined
      }
      right={
        <Glass style={[styles.headerButtons, glassStyles.capsule]}>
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
            disabled={creating || offline}
            label={t('sidebar.createPlaylist')}
            onPress={() => void createPlaylist()}
          />
          <View ref={searchButton} collapsable={false}>
            {/* The field's magnifier takes over, or the icon would be seen twice. */}
            <Animated.View style={searchButtonStyle}>
              <IconButton
                testID="library-search"
                icon={icons.search}
                label={t('topbar.searchPlaceholder')}
                onPress={openSearch}
              />
            </Animated.View>
          </View>
        </Glass>
      }>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipsRow}
        contentContainerStyle={styles.chips}>
        {FILTERS.filter((f) => !offline || f.key === 'downloaded').map(({ key, label }) => {
          const selected = filter === key;
          return (
            <Glass
              key={key}
              interactive
              tint={selected ? colors.foreground : undefined}
              style={glassStyles.capsule}
              flat={{ backgroundColor: selected ? colors.foreground : colors.card }}>
            <Pressable
              testID={`filter-${key}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setFilter(selected ? null : key)}
              style={styles.chip}>
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{t(label)}</Text>
            </Pressable>
            </Glass>
          );
        })}
      </ScrollView>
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
          contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) =>
            grid ? (
              <MediaCard
                testID={`library-${item.type}-${item._id}`}
                size={cardSize}
                title={item.title}
                subtitle={subtitle(item)}
                images={images(item)}
                round={item.type === 'artist'}
                downloaded={downloadedIds.has(item._id)}
                onPress={() => open(item)}
              />
            ) : (
              <MediaRow
                coverSize={64}
                testID={`library-${item.type}-${item._id}`}
                title={item.title}
                subtitle={subtitle(item)}
                images={images(item)}
                round={item.type === 'artist'}
                onPress={() => open(item)}
                right={
                  downloadedIds.has(item._id) ? (
                    <Icon name={icons.downloaded} size={22} color={colors.primary} />
                  ) : null
                }
              />
            )
          }
          ListEmptyComponent={
            isError ? (
              <MessageState message={t('errors.loadingFailed')} onRetry={() => void refetch()} />
            ) : (
              <MessageState
                message={t(
                  query.trim()
                    ? 'sidebar.noSearchResults'
                    : fromDisk
                      ? 'mobile.noDownloads'
                      : 'sidebar.emptyLibrary',
                )}
              />
            )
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
  },
  chipText: { ...typography.label, fontSize: 13, color: colors.foreground },
  chipTextSelected: { color: '#000' },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  columns: { gap: spacing.md, marginBottom: spacing.lg },
});
