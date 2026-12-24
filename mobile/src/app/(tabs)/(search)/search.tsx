import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useGlobalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { getHubDisplayName, getPlaylistDisplayTitle, playlistOwnerLabel } from '@moodify/shared/lib/entityDisplay';
import { getArtistNames } from '@moodify/shared/lib/format';
import type { Hub, ImageVariant, RecentSearchItem, Song } from '@moodify/shared/types';
import { useBackButton } from '@/hooks/useBackButton';
import { useTranslate } from '@/hooks/useTranslate';
import { Cover } from '@/components/Cover';
import { HeroCard, HeroLine } from '@/components/HeroCard';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MediaRow } from '@/components/MediaRow';
import { OfflineState } from '@/components/OfflineState';
import { Screen } from '@/components/Screen';
import { SongRow } from '@/components/SongRow';
import { LoadingState, MessageState } from '@/components/States';
import {
  useHubsForUser,
  useHubTree,
  useRecentSearches,
  useRecentSearchActions,
  useSearchQuery,
  useSearchSuggestions,
} from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES, DEFAULT_USER_IMAGES } from '@/lib/cdn';
import { openAlbum, openArtist, openHub, openPlaylist, openUser } from '@/lib/navigation';
import { useNetworkStore } from '@/offline/network';
import { colors, radius, spacing, typography } from '@/theme';
import { Glass, glassStyles, useTabBarInset } from '@/components/Glass';

const DEBOUNCE_MS = 250;
const PREVIEW = 5;

const CATEGORIES = ['songs', 'artists', 'albums', 'playlists', 'users'] as const;
type Category = (typeof CATEGORIES)[number];

/** Section of results with the web's "show all / show less". */
function Results<T>({
  title,
  items,
  render,
  expanded,
}: {
  title: string;
  items: T[];
  render: (item: T) => ReactNode;
  /** Show every item (the category's own tab). */
  expanded: boolean;
}) {
  const { t } = useTranslation();
  const [showAll, setAll] = useState(false);
  const all = showAll || expanded;
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.heading}>
          {title}
        </Text>
        {!expanded && items.length > PREVIEW ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setAll(!all)}>
            <Text style={styles.link}>{t(all ? 'searchpage.showLess' : 'searchpage.showAll')}</Text>
          </Pressable>
        ) : null}
      </View>
      {(all ? items : items.slice(0, PREVIEW)).map(render)}
    </View>
  );
}

function HubCard({ hub, width }: { hub: Hub; width: number }) {
  const { i18n } = useTranslation();
  const translate = useTranslate();
  const name = getHubDisplayName(hub, i18n.language, translate);
  const covers = (hub.previewCovers ?? []).slice(0, 3);
  const coverSize = Math.round(width * 0.52);
  return (
    <Pressable
      testID={`hub-${hub._id}`}
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={() => openHub(hub._id)}
      style={({ pressed }) => [
        styles.hub,
        { width, height: width * 0.72, backgroundColor: hub.accentColor },
        pressed && styles.pressed,
      ]}>
      {covers
        .map((cover, index) => (
          <Cover
            key={index}
            images={cover.images}
            size={coverSize}
            rounded={cover.entityType === 'artist' ? coverSize / 2 : radius.md}
            style={[
              styles.hubCover,
              {
                transform: [
                  { translateX: index * 5 },
                  { translateY: index * 3 },
                  { rotate: `${8 + index * 6}deg` },
                  { scale: 1 - index * 0.05 },
                ],
              },
            ]}
          />
        ))
        .reverse()}
      <View style={styles.hubShade}>
        <Text numberOfLines={2} style={styles.hubName}>
          {name}
        </Text>
      </View>
    </Pressable>
  );
}

function HubGrid() {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const tree = useHubTree();
  const { data: forYouIds = [] } = useHubsForUser();
  const card = Math.floor((width - spacing.lg * 2 - spacing.md) / 2);
  if (tree.isPending) return <LoadingState />;
  if (tree.isError) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void tree.refetch()} />;
  }
  // Genres of the user's taste lead; the sort keeps the order of the rest.
  const rank = (hub: Hub) => {
    const i = forYouIds.indexOf(hub._id);
    return i === -1 ? forYouIds.length : i;
  };
  const hubs = [...tree.data.genres].sort((a, b) => rank(a) - rank(b)).concat(tree.data.contexts);
  if (hubs.length === 0) return <MessageState message={t('searchpage.noHubs')} />;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.heading, styles.hubHeading]}>
        {t('searchpage.browseAll')}
      </Text>
      <View style={styles.hubs}>
        {hubs.map((hub) => (
          <HubCard key={hub._id} hub={hub} width={card} />
        ))}
      </View>
    </View>
  );
}

function RecentSearches() {
  const { t } = useTranslation();
  const recent = useRecentSearches();
  const actions = useRecentSearchActions();
  const items = recent.data ?? [];

  if (recent.isPending) return <LoadingState />;
  if (items.length === 0) return <MessageState message={t('searchpage.noRecentSearches')} />;

  const open = (item: RecentSearchItem) => {
    switch (item.itemType) {
      case 'Artist':
        openArtist(item._id);
        break;
      case 'Album':
        openAlbum(item._id);
        break;
      case 'Song':
        if (item.albumId) openAlbum(item.albumId);
        break;
      case 'Playlist':
        openPlaylist(item._id);
        break;
      case 'User':
        openUser(item._id);
        break;
    }
  };

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.heading}>
          {t('searchpage.recentSearches')}
        </Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={actions.clear}>
          <Text style={styles.link}>{t('searchpage.clear')}</Text>
        </Pressable>
      </View>
      {items.map((item) => {
        const translatable = item as RecentSearchItem & { isTranslatable?: boolean };
        const title = translatable.isTranslatable
          ? t(item.title ?? '')
          : (item.title ?? item.name ?? '');
        let subtitle = t(`sidebar.subtitle.${item.itemType.toLowerCase()}`, item.itemType);
        if ((item.itemType === 'Album' || item.itemType === 'Song') && item.artist?.length) {
          subtitle += ` • ${item.artist.map((a) => a.name).join(', ')}`;
        } else if (item.itemType === 'Playlist') {
          subtitle += ` • ${playlistOwnerLabel(item.owner, t('common.unknownArtist'))}`;
        }
        const round = item.itemType === 'Artist' || item.itemType === 'User';
        return (
          <MediaRow
            key={item.searchId}
            title={title}
            subtitle={subtitle}
            images={
              item.images?.length || !round
                ? item.images
                : item.itemType === 'User'
                  ? DEFAULT_USER_IMAGES
                  : DEFAULT_ARTIST_IMAGES
            }
            round={round}
            onPress={() => open(item)}
            right={
              <IconButton
                icon={icons.close}
                size={16}
                color={colors.mutedForeground}
                label={t('mobile.remove')}
                onPress={() => actions.remove(item.searchId)}
              />
            }
          />
        );
      })}
    </View>
  );
}

/** Large card for the single best match. */
function TopResult({
  title,
  subtitle,
  note,
  images,
  round,
  accent,
  onPress,
}: {
  title: string;
  subtitle: string;
  note?: string;
  /** Cover colour filling the card. */
  accent?: string | null;
  images?: ImageVariant[] | null;
  round?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.heading, styles.topHeading]}>
        {t('searchpage.topResult')}
      </Text>
      <HeroCard
        testID="search-top-result"
        accessibilityLabel={`${title}, ${subtitle}`}
        onPress={onPress}
        images={images}
        round={round}
        accent={accent || '#52525b'}
        title={title}>
        <HeroLine>{subtitle}</HeroLine>
        {note ? <HeroLine quote>«{note}»</HeroLine> : null}
      </HeroCard>
    </View>
  );
}

/** What the field offers while typing, before the full results are opened. */
function Suggestions({ query, onSubmit }: { query: string; onSubmit: () => void }) {
  const { t } = useTranslation();
  const suggestions = useSearchSuggestions(query);
  const { add } = useRecentSearchActions();

  return (
    <View style={styles.section}>
      {suggestions.data?.topResults.map((item) => {
        if (item.kind === 'song') {
          return (
            <SongRow
              key={item._id}
              song={item}
              onPress={() => {
                add(item._id, 'Song');
                if (item.albumId) openAlbum(item.albumId);
              }}
            />
          );
        }
        const artist = item.kind === 'artist';
        return (
          <MediaRow
            key={item._id}
            title={item.kind === 'artist' ? item.name : item.title}
            subtitle={
              item.kind === 'artist'
                ? t('sidebar.subtitle.artist')
                : getArtistNames(item.artist)
            }
            images={artist && !item.images?.length ? DEFAULT_ARTIST_IMAGES : item.images}
            round={artist}
            onPress={() => {
              add(item._id, artist ? 'Artist' : 'Album');
              if (artist) openArtist(item._id);
              else openAlbum(item._id);
            }}
          />
        );
      })}
      <Pressable
        testID="search-all-results"
        accessibilityRole="button"
        onPress={onSubmit}
        style={({ pressed }) => [styles.allResults, pressed && styles.pressed]}>
        <Icon name={icons.search} size={18} color={colors.mutedForeground} />
        <Text numberOfLines={1} style={styles.allResultsText}>
          {t('searchpage.allResultsFor', { query })}
        </Text>
      </Pressable>
    </View>
  );
}

function SearchResults({ query }: { query: string }) {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const search = useSearchQuery(query);
  const { add } = useRecentSearchActions();
  const [picked, setPicked] = useState<Category | null>(null);

  if (search.isPending) return <LoadingState />;
  if (search.isError) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void search.refetch()} />;
  }
  const { top, songs, albums, artists, playlists, users } = search.data;
  if (!songs.length && !albums.length && !artists.length && !playlists.length && !users.length) {
    return <MessageState message={t('searchpage.noResults')} />;
  }

  // Like the web: a found song opens its album.
  const openSong = (song: Song) => {
    add(song._id, 'Song');
    if (song.albumId) openAlbum(song.albumId);
  };

  const found = { songs, artists, albums, playlists, users };
  const tabs = CATEGORIES.filter((category) => found[category].length > 0);
  const tab = picked && tabs.includes(picked) ? picked : null;
  const shown = <T,>(category: Category, items: T[]) => (tab && tab !== category ? [] : items);
  const expanded = tab !== null;

  const renderTop = () => {
    if (!top || tab) return null;
    if (top.kind === 'artist') {
      const artist = artists.find((a) => a._id === top.id);
      if (!artist) return null;
      return (
        <TopResult
          title={artist.name}
          subtitle={t('searchpage.kind.artist')}
          accent={artist.coverAccentHex}
          images={artist.images?.length ? artist.images : DEFAULT_ARTIST_IMAGES}
          round
          onPress={() => {
            add(artist._id, 'Artist');
            openArtist(artist._id);
          }}
        />
      );
    }
    if (top.kind === 'album') {
      const album = albums.find((a) => a._id === top.id);
      if (!album) return null;
      return (
        <TopResult
          title={album.title}
          accent={album.coverAccentHex}
          subtitle={`${t('searchpage.kind.album')} • ${getArtistNames(album.artist)}`}
          images={album.images}
          onPress={() => {
            add(album._id, 'Album');
            openAlbum(album._id);
          }}
        />
      );
    }
    const song = songs.find((s) => s._id === top.id);
    if (!song) return null;
    return (
      <TopResult
        title={song.title}
        accent={song.coverAccentHex}
        subtitle={`${t('searchpage.kind.song')} • ${getArtistNames(song.artist)}`}
        note={song.lyricsMatch}
        images={song.images}
        onPress={() => openSong(song)}
      />
    );
  };

  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={styles.tabs}
        contentContainerStyle={styles.tabsContent}>
        {tabs.map((key) => (
          <Glass
            key={key}
            interactive
            tint={tab === key ? colors.foreground : undefined}
            style={glassStyles.capsule}
            flat={{ backgroundColor: tab === key ? colors.foreground : colors.card }}>
          <Pressable
            testID={`search-tab-${key}`}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === key }}
            hitSlop={6}
            onPress={() => setPicked(tab === key ? null : key)}
            style={styles.tab}>
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>
              {t(`searchpage.${key}`)}
            </Text>
          </Pressable>
          </Glass>
        ))}
      </ScrollView>
      {renderTop()}
      <Results
        title={t('searchpage.artists')}
        items={shown('artists', artists)}
        expanded={expanded}
        render={(artist) => (
          <MediaRow
            key={artist._id}
            testID={`result-artist-${artist._id}`}
            title={artist.name}
            subtitle={t('sidebar.subtitle.artist')}
            images={artist.images?.length ? artist.images : DEFAULT_ARTIST_IMAGES}
            round
            onPress={() => {
              add(artist._id, 'Artist');
              openArtist(artist._id);
            }}
          />
        )}
      />
      <Results
        title={t('searchpage.songs')}
        items={shown('songs', songs)}
        expanded={expanded}
        render={(song) => <SongRow key={song._id} song={song} onPress={() => openSong(song)} />}
      />
      <Results
        title={t('searchpage.albums')}
        items={shown('albums', albums)}
        expanded={expanded}
        render={(album) => (
          <MediaRow
            key={album._id}
            testID={`result-album-${album._id}`}
            title={album.title}
            subtitle={getArtistNames(album.artist)}
            images={album.images}
            onPress={() => {
              add(album._id, 'Album');
              openAlbum(album._id);
            }}
          />
        )}
      />
      <Results
        title={t('searchpage.playlists')}
        items={shown('playlists', playlists)}
        expanded={expanded}
        render={(playlist) => {
          const title = getPlaylistDisplayTitle(playlist, i18n.language, translate);
          return (
            <MediaRow
              key={playlist._id}
              title={title}
              subtitle={playlistOwnerLabel(playlist.owner, t('common.unknownArtist'))}
              images={playlist.images}
              onPress={() => {
                add(playlist._id, 'Playlist');
                openPlaylist(playlist._id);
              }}
            />
          );
        }}
      />
      <Results
        title={t('searchpage.users')}
        items={shown('users', users)}
        expanded={expanded}
        render={(user) => (
          <MediaRow
            key={user._id}
            title={user.fullName}
            subtitle={t('sidebar.subtitle.user')}
            images={user.images?.length ? user.images : DEFAULT_USER_IMAGES}
            round
            onPress={() => {
              add(user._id, 'User');
              openUser(user._id);
            }}
          />
        )}
      />
    </View>
  );
}

export default function SearchScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  // `moodify://search?q=…` prefills the field.
  // Global params: native tabs don't hand a link's params to a mounted screen.
  // They go away on the next page, which must not clear the field.
  const { q } = useGlobalSearchParams<{ q?: string }>();
  const [input, setInput] = useState(q ?? '');
  const [query, setQuery] = useState(q ?? '');
  const [focused, setFocused] = useState(false);
  // The query whose full results are open; anything else typed shows suggestions.
  const [submitted, setSubmitted] = useState(q ?? '');
  const offline = useNetworkStore((s) => s.isOffline);

  const [lastParam, setLastParam] = useState(q);
  if (q !== undefined && q !== lastParam) {
    setLastParam(q);
    setInput(q ?? '');
    setQuery(q ?? '');
    setSubmitted(q ?? '');
  }

  const submit = () => {
    const text = input.trim();
    setQuery(text);
    setSubmitted(text);
    TextInput.State.currentlyFocusedInput()?.blur();
  };

  const cancel = () => {
    setInput('');
    setQuery('');
    setSubmitted('');
    setFocused(false);
    TextInput.State.currentlyFocusedInput()?.blur();
  };
  useBackButton(focused, cancel);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input]);

  // Recent searches stay up after the keyboard closes, until "Cancel".
  const showRecent = focused && !input.trim();

  // Neither search nor browsing works without the network (web: /offline).
  if (offline) {
    return (
      <Screen title={t('bottomNav.search')} padded={false}>
        <OfflineState />
      </Screen>
    );
  }

  return (
    <Screen title={t('bottomNav.search')} padded={false}>
      <View style={styles.searchRow}>
        <Glass style={styles.field} flat={styles.fieldFlat}>
          <Icon name={icons.search} size={18} color={colors.mutedForeground} />
          <TextInput
            testID="search-input"
            value={input}
            onChangeText={setInput}
            onFocus={() => setFocused(true)}
            placeholder={t('topbar.searchPlaceholder')}
            placeholderTextColor={colors.mutedForeground}
            selectionColor={colors.primary}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            onSubmitEditing={submit}
            style={styles.input}
          />
          {input ? (
            <IconButton
              icon={icons.close}
              size={14}
              color={colors.mutedForeground}
              label={t('mobile.clearSearch')}
              onPress={() => {
                setInput('');
                setQuery('');
                setSubmitted('');
              }}
            />
          ) : null}
        </Glass>
        {focused ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={cancel}>
            <Text style={styles.cancel}>{t('mobile.cancel')}</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + tabBar }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag">
        {input.trim() && input.trim() === submitted ? (
          <SearchResults key={submitted} query={submitted} />
        ) : input.trim() && query ? (
          <Suggestions query={query} onSubmit={submit} />
        ) : showRecent ? (
          <RecentSearches />
        ) : (
          <HubGrid />
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 44,
    paddingLeft: spacing.md,
    borderRadius: radius.full,
  },
  fieldFlat: { backgroundColor: colors.card },
  input: { flex: 1, fontSize: 16, color: colors.foreground, height: 44 },
  cancel: { ...typography.body, color: colors.foreground },
  content: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  section: { marginTop: spacing.lg },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.xs,
  },
  heading: { ...typography.heading, color: colors.foreground, flexShrink: 1 },
  link: { ...typography.label, color: colors.mutedForeground },
  hubHeading: { marginBottom: spacing.md },
  hubs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  hub: { borderRadius: radius.xl, overflow: 'hidden' },
  hubCover: { position: 'absolute', right: spacing.sm, top: spacing.sm },
  hubShade: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    padding: spacing.md,
    experimental_backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0) 40%, rgba(0,0,0,0.7) 100%)',
  },
  hubName: { ...typography.body, color: colors.foreground, fontWeight: '700' },
  tabs: { marginTop: spacing.sm, marginHorizontal: -spacing.lg },
  tabsContent: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  tab: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  tabText: { ...typography.label, color: colors.foreground },
  tabTextActive: { color: '#000' },
  topHeading: { marginBottom: spacing.md },
  allResults: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  allResultsText: { ...typography.body, color: colors.foreground, flexShrink: 1 },
  pressed: { opacity: 0.6 },
});
