import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  fetchDiscoverSearchCategory,
  fetchDiscoverSearchPreview,
  type DiscoverSearchCategory,
} from '@moodify/shared/api/search';
import { getArtistNames } from '@moodify/shared/lib/format';
import type { Album, Artist, Song } from '@moodify/shared/types';
import { Cover } from '@/components/Cover';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MediaRow } from '@/components/MediaRow';
import { LoadingState, MessageState } from '@/components/States';
import { useAlbum, useArtist, usePlaylist, usePlaylistRecommendations } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES } from '@/lib/cdn';
import { playFromList } from '@/lib/play';
import { addSongToPlaylist } from '@/lib/playlists';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';
import { useBackButton } from '@/hooks/useBackButton';
import { ClearButton } from '@/components/ClearButton';
import { useModalTopInset } from '@/components/FormScrollView';
import { Glass, LIQUID_GLASS, glassStyles } from '@/components/Glass';

type View_ =
  | { kind: 'root' }
  | { kind: 'artist'; id: string; title: string }
  | { kind: 'album'; id: string; title: string }
  | { kind: 'category'; category: DiscoverSearchCategory; query: string; title: string };

interface Ctx {
  playlistId: string;
  added: Set<string>;
  push: (view: View_) => void;
}

/** Song with an "add to this playlist" button; tapping it plays a preview list. */
function Songs({ ctx, songs, source, title }: { ctx: Ctx; songs: Song[]; source: string; title: string }) {
  const { t } = useTranslation();
  const currentId = usePlayerStore((s) => s.currentSong?._id);
  const [busy, setBusy] = useState<string | null>(null);

  const add = async (songId: string) => {
    setBusy(songId);
    await addSongToPlaylist(ctx.playlistId, songId);
    setBusy(null);
  };

  return songs.map((song, index) => {
    const added = ctx.added.has(song._id);
    const names = getArtistNames(song.artist);
    return (
      <View key={song._id} style={styles.song}>
        <Pressable
          testID={`discover-song-${song._id}`}
          accessibilityRole="button"
          accessibilityLabel={`${song.title}, ${names}`}
          onPress={() =>
            playFromList(songs, index, {
              type: 'playlist',
              entityId: `${ctx.playlistId}:${source}`,
              entityTitle: title,
            })
          }
          style={({ pressed }) => [styles.songMain, pressed && styles.pressed]}>
          <Cover images={song.images} size={48} rounded={radius.sm} />
          <View style={styles.songText}>
            <Text numberOfLines={1} style={[styles.songTitle, currentId === song._id && styles.current]}>
              {song.title}
            </Text>
            <Text numberOfLines={1} style={styles.songArtist}>
              {names}
            </Text>
          </View>
        </Pressable>
        <IconButton
          testID={`discover-add-${song._id}`}
          icon={added ? icons.checkCircle : icons.addCircle}
          size={26}
          active={added}
          disabled={added || busy === song._id}
          label={t(added ? 'pages.playlist.discover.added' : 'pages.playlist.discover.add')}
          onPress={() => void add(song._id)}
        />
      </View>
    );
  });
}

const chevron = <Icon name={icons.chevronRight} size={16} color={colors.mutedForeground} />;

function AlbumRow({ ctx, album }: { ctx: Ctx; album: Album }) {
  const { t } = useTranslation();
  return (
    <MediaRow
      title={album.title}
      subtitle={t('pages.playlist.discover.album')}
      images={album.images}
      onPress={() => ctx.push({ kind: 'album', id: album._id, title: album.title })}
      right={chevron}
    />
  );
}

function ArtistRow({ ctx, artist }: { ctx: Ctx; artist: Artist }) {
  const { t } = useTranslation();
  return (
    <MediaRow
      title={artist.name}
      subtitle={t('pages.playlist.discover.artist')}
      images={artist.images?.length ? artist.images : DEFAULT_ARTIST_IMAGES}
      round
      onPress={() => ctx.push({ kind: 'artist', id: artist._id, title: artist.name })}
      right={chevron}
    />
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <Text accessibilityRole="header" style={styles.heading}>
    {children}
  </Text>
);

function Recommended({ ctx }: { ctx: Ctx }) {
  const { t } = useTranslation();
  const query = usePlaylistRecommendations(ctx.playlistId);
  if (query.isPending) return <LoadingState />;
  if (!query.data?.length) return null;
  return (
    <>
      <View style={styles.sectionHeader}>
        <Heading>{t('pages.playlist.discover.recommended')}</Heading>
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          disabled={query.isFetching}
          onPress={() => void query.refetch()}>
          <Text style={[styles.link, query.isFetching && styles.pressed]}>
            {t('pages.playlist.discover.refresh')}
          </Text>
        </Pressable>
      </View>
      <Songs ctx={ctx} songs={query.data} source="recommendations" title={t('pages.playlist.discover.recommended')} />
    </>
  );
}

function SearchPreview({ ctx, query }: { ctx: Ctx; query: string }) {
  const { t } = useTranslation();
  const search = useQuery({
    queryKey: ['search', 'discover', query],
    queryFn: () => fetchDiscoverSearchPreview(query),
  });
  if (search.isPending) return <LoadingState />;
  if (search.isError) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void search.refetch()} />;
  }
  const { topResults, counts } = search.data;
  if (!topResults.length && !counts.songs && !counts.albums && !counts.artists) {
    return <MessageState message={t('pages.playlist.discover.noResults')} />;
  }
  const songs = topResults.filter((r) => r.kind === 'song');
  const categories = [
    { category: 'songs', label: t('pages.playlist.discover.songsSection') },
    { category: 'albums', label: t('pages.playlist.discover.albumsSection') },
    { category: 'artists', label: t('pages.playlist.discover.artistsSection') },
  ] as const;
  return (
    <>
      <Heading>{t('pages.playlist.discover.topResults')}</Heading>
      <Songs ctx={ctx} songs={songs} source="search-preview" title={t('pages.playlist.discover.topResults')} />
      {topResults.map((item) =>
        item.kind === 'album' ? (
          <AlbumRow key={item._id} ctx={ctx} album={item} />
        ) : item.kind === 'artist' ? (
          <ArtistRow key={item._id} ctx={ctx} artist={item} />
        ) : null,
      )}
      {categories.map(({ category, label }) =>
        counts[category] > 0 ? (
          <Pressable
            key={category}
            accessibilityRole="button"
            onPress={() => ctx.push({ kind: 'category', category, query, title: label })}
            style={({ pressed }) => [styles.seeAll, pressed && styles.pressed]}>
            <Text style={styles.seeAllText}>{t('pages.playlist.discover.seeAll', { entity: label })}</Text>
            {chevron}
          </Pressable>
        ) : null,
      )}
    </>
  );
}

function CategoryView({ ctx, view }: { ctx: Ctx; view: Extract<View_, { kind: 'category' }> }) {
  const { t } = useTranslation();
  const search = useQuery({
    queryKey: ['search', 'discover', view.query, view.category],
    queryFn: () => fetchDiscoverSearchCategory(view.query, view.category),
  });
  if (search.isPending) return <LoadingState />;
  if (search.isError) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void search.refetch()} />;
  }
  const { songs, albums, artists } = search.data;
  if (!search.data[view.category].length) {
    return <MessageState message={t('pages.playlist.discover.noResults')} />;
  }
  if (view.category === 'songs') {
    return <Songs ctx={ctx} songs={songs} source={`search-songs:${view.query}`} title={view.title} />;
  }
  return view.category === 'albums'
    ? albums.map((album) => <AlbumRow key={album._id} ctx={ctx} album={album} />)
    : artists.map((artist) => <ArtistRow key={artist._id} ctx={ctx} artist={artist} />);
}

function ArtistView({ ctx, id, title }: { ctx: Ctx; id: string; title: string }) {
  const { t } = useTranslation();
  const query = useArtist(id);
  if (query.isPending) return <LoadingState />;
  const artist = query.data?.artist;
  if (!artist) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void query.refetch()} />;
  }
  return (
    <>
      {artist.songs?.length ? (
        <>
          <Heading>{t('pages.playlist.discover.popular')}</Heading>
          <Songs ctx={ctx} songs={artist.songs} source={`artist:${id}`} title={title} />
        </>
      ) : null}
      {artist.albums?.length ? (
        <>
          <Heading>{t('pages.playlist.discover.albums')}</Heading>
          {artist.albums.map((album) => (
            <AlbumRow key={album._id} ctx={ctx} album={album} />
          ))}
        </>
      ) : null}
    </>
  );
}

function AlbumView({ ctx, id, title }: { ctx: Ctx; id: string; title: string }) {
  const { t } = useTranslation();
  const query = useAlbum(id);
  if (query.isPending) return <LoadingState />;
  if (!query.data) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void query.refetch()} />;
  }
  if (!query.data.songs?.length) {
    return <MessageState message={t('pages.playlist.discover.noResults')} />;
  }
  return <Songs ctx={ctx} songs={query.data.songs} source={`album:${id}`} title={title} />;
}

/** Find tracks for a playlist (web: PlaylistDiscoverSection). */
export default function PlaylistAddSongsScreen() {
  const top = useModalTopInset();
  const { t } = useTranslation();
  // `q` prefills the field, as on the search tab.
  const { id, q } = useLocalSearchParams<{ id: string; q?: string }>();
  const playlist = usePlaylist(id).data;
  const [input, setInput] = useState(q ?? '');
  const [query, setQuery] = useState(q ?? '');
  const [stack, setStack] = useState<View_[]>([{ kind: 'root' }]);
  const view = stack[stack.length - 1];
  const up = () => setStack((s) => s.slice(0, -1));
  useBackButton(stack.length > 1, up);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);

  const ctx: Ctx = {
    playlistId: id,
    added: new Set(playlist?.songs.map((song) => song._id)),
    push: (next) => setStack((s) => [...s, next]),
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.top, { paddingTop: spacing.lg + top }]}>
        {view.kind === 'root' ? (
          <View style={styles.side} />
        ) : (
          <IconButton
            glass
            testID="discover-back"
            icon={icons.back}
            label={t('pages.playlist.discover.back')}
            onPress={up}
          />
        )}
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {view.kind === 'root' ? t('pages.playlist.actions.addSong') : view.title}
        </Text>
        <Glass interactive style={glassStyles.capsule}>
          <Pressable testID="discover-done" accessibilityRole="button" hitSlop={10} onPress={() => router.back()}>
            <Text style={styles.done}>{t('player.done')}</Text>
          </Pressable>
        </Glass>
      </View>
      {view.kind === 'root' ? (
        <View style={styles.field}>
        <TextInput
          testID="discover-input"
          value={input}
          onChangeText={setInput}
          placeholder={t('pages.playlist.discover.searchPlaceholder')}
          placeholderTextColor={colors.mutedForeground}
          selectionColor={colors.primary}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          style={styles.input}
        />
        <ClearButton value={input} onClear={() => setInput('')} />
        </View>
      ) : null}
      <ScrollView
        // A new view starts at the top.
        key={stack.length}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag">
        {view.kind === 'artist' ? (
          <ArtistView ctx={ctx} id={view.id} title={view.title} />
        ) : view.kind === 'album' ? (
          <AlbumView ctx={ctx} id={view.id} title={view.title} />
        ) : view.kind === 'category' ? (
          <CategoryView ctx={ctx} view={view} />
        ) : input.trim() && query ? (
          <SearchPreview ctx={ctx} query={query} />
        ) : playlist && playlist.songs.length > 3 ? (
          // Recommendations need a few tracks to go on, as on the web.
          <Recommended ctx={ctx} />
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  side: { width: 44, height: 44 },
  title: { ...typography.heading, fontSize: 17, color: colors.foreground, flex: 1, textAlign: 'center' },
  done: {
    ...typography.label,
    color: colors.primary,
    minWidth: 44,
    textAlign: 'right',
    ...(LIQUID_GLASS && { paddingHorizontal: spacing.lg, paddingVertical: spacing.md }),
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.lg,
    marginBottom: spacing.xs,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
  },
  input: {
    flex: 1,
    height: 44,
    fontSize: 16,
    paddingHorizontal: spacing.lg,
    color: colors.foreground,
  },
  content: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  heading: { ...typography.heading, color: colors.foreground, marginTop: spacing.lg, marginBottom: spacing.xs },
  link: { ...typography.label, color: colors.mutedForeground, marginTop: spacing.md },
  song: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  songMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  songText: { flex: 1, minWidth: 0, gap: 2 },
  songTitle: { ...typography.body, color: colors.foreground },
  songArtist: { ...typography.caption, color: colors.mutedForeground },
  current: { color: colors.primary },
  seeAll: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  seeAllText: { ...typography.label, color: colors.foreground },
  pressed: { opacity: 0.5 },
});
