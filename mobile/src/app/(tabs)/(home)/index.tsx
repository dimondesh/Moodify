import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { HomeSectionId } from '@moodify/shared/api/home';
import type { Album, DisplayItem, Song } from '@moodify/shared/types';
import { Cover } from '@/components/Cover';
import { EntityCarousel } from '@/components/EntityCarousel';
import { OfflineState } from '@/components/OfflineState';
import { UpdateBanner } from '@/components/UpdateBanner';
import { Screen } from '@/components/Screen';
import { LoadingState, MessageState } from '@/components/States';
import { useHomeBootstrap, useRefreshHomeOnReturn } from '@/hooks/queries';
import { openAllSongs, openList } from '@/lib/navigation';
import { useNetworkStore } from '@/offline/network';
import { usePlayerStore } from '@/player/usePlayerStore';
import { openSongOptions } from '@/stores/useSongSheetStore';
import { colors, radius, spacing, typography } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

const FEATURED = new Set<HomeSectionId>(['quickPicks', 'trendingSongs']);
const ALBUMS = new Set<HomeSectionId>(['trendingAlbums', 'albumsYouMightLike']);

/** Cards a row shows before "show all", and the sections that have one (web: HomePage). */
const ROW_LIMIT = 12;
const GRID_SECTIONS = new Set<HomeSectionId>([
  'trendingAlbums',
  'albumsYouMightLike',
  'trendingArtists',
  'artistsYouMightLike',
]);

function showAll(id: HomeSectionId, title: string, items: DisplayItem[]) {
  if (items.length <= ROW_LIMIT) return undefined;
  if (GRID_SECTIONS.has(id)) return () => openList(title, items);
  if (id !== 'recentlyListened') return undefined;
  const songs = items.flatMap((item) => ('songs' in item && item.songs ? item.songs : []));
  return songs.length > 0 ? () => openAllSongs(title, songs) : undefined;
}

function greetingKey(hour: number) {
  if (hour < 12) return 'greetings.morning';
  if (hour < 18) return 'greetings.afternoon';
  return 'greetings.evening';
}

/** Two-column quick picks (web: FeaturedSection on phones). */
function FeaturedGrid({ songs }: { songs: Song[] }) {
  const currentId = usePlayerStore((s) => s.currentSong?._id);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  return (
    <View style={styles.grid}>
      {songs.slice(0, 6).map((song, index) => {
        const active = isPlaying && currentId === song._id;
        return (
          <Pressable
            key={song._id}
            testID={`featured-${index}`}
            accessibilityRole="button"
            accessibilityLabel={song.title}
            onPress={() => {
              const { togglePlay, playAlbum } = usePlayerStore.getState();
              if (active) togglePlay();
              else void playAlbum(songs, index);
            }}
            onLongPress={() => openSongOptions(song)}
            style={({ pressed }) => [styles.tile, active && styles.tileActive, pressed && styles.pressed]}>
            <Cover images={song.images} size={56} rounded={0} />
            <Text numberOfLines={2} style={[styles.tileTitle, active && styles.current]}>
              {song.title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function HomeScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const home = useHomeBootstrap();
  useFocusEffect(useRefreshHomeOnReturn());
  const offline = useNetworkStore((s) => s.isOffline);
  const sections = useMemo(
    () => (home.data?.sections ?? []).filter((s) => s.items.length > 0),
    [home.data],
  );
  const featured = useMemo(
    () =>
      (sections.find((s) => FEATURED.has(s.id))?.items ?? []).filter(
        (item): item is Song & { itemType: 'song' } => item.itemType === 'song',
      ),
    [sections],
  );

  // Same as the web: with nothing in the player, seed the queue from the feed.
  const hasSong = usePlayerStore((s) => Boolean(s.currentSong));
  useEffect(() => {
    if (hasSong || !home.data) return;
    const songs = [
      ...featured,
      ...sections
        .filter((s) => ALBUMS.has(s.id))
        .flatMap((s) => (s.items as unknown as Album[]).flatMap((a) => a.songs || [])),
    ];
    if (songs.length > 0) usePlayerStore.getState().initializeQueue(songs);
  }, [hasSong, home.data, featured, sections]);

  return (
    <Screen title={t(greetingKey(new Date().getHours()))} padded={false}>
      {offline ? (
        // Nothing on the feed can play: point to the downloads, as the web does.
        <OfflineState />
      ) : home.isPending ? (
        <LoadingState />
      ) : (
        <ScrollView
          testID="home-feed"
          contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + tabBar }]}>
          <UpdateBanner inset />
          {home.isError && sections.length === 0 ? (
            <MessageState message={t('errors.loadingFailed')} onRetry={() => void home.refetch()} />
          ) : (
            sections.map((section) =>
              FEATURED.has(section.id) ? (
                <FeaturedGrid key={section.id} songs={featured} />
              ) : (
                <EntityCarousel
                  key={section.id}
                  title={t(`homepage.${section.id}`)}
                  items={section.items.slice(0, ROW_LIMIT)}
                  onShowAll={showAll(section.id, t(`homepage.${section.id}`), section.items)}
                />
              ),
            )
          )}
        </ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingBottom: spacing.xxl },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg },
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingRight: spacing.sm,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  tileActive: { backgroundColor: colors.primaryTint },
  tileTitle: { ...typography.label, fontSize: 13, color: colors.foreground, flex: 1 },
  current: { color: colors.primary },
  pressed: { opacity: 0.6 },
});
