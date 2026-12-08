import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { getHubDisplayName, getPlaylistDisplayTitle, playlistOwnerLabel } from '@moodify/shared/lib/entityDisplay';
import { getArtistNames } from '@moodify/shared/lib/format';
import type { Hub, RecentSearchItem, Song } from '@moodify/shared/types';
import { useTranslate } from '@/hooks/useTranslate';
import { Cover } from '@/components/Cover';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MediaRow } from '@/components/MediaRow';
import { OfflineState } from '@/components/OfflineState';
import { Screen } from '@/components/Screen';
import { SongRow } from '@/components/SongRow';
import { LoadingState, MessageState } from '@/components/States';
import { useHubs, useRecentSearches, useRecentSearchActions, useSearchQuery } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES, DEFAULT_USER_IMAGES } from '@/lib/cdn';
import { openAlbum, openArtist, openHub, openPlaylist, openUser } from '@/lib/navigation';
import { useNetworkStore } from '@/offline/network';
import { colors, radius, spacing, typography } from '@/theme';

const DEBOUNCE_MS = 400;
const PREVIEW = 5;

/** Section of results with the web's "show all / show less". */
function Results<T>({ title, items, render }: { title: string; items: T[]; render: (item: T) => ReactNode }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.heading}>
          {title}
        </Text>
        {items.length > PREVIEW ? (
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
  const hubs = useHubs();
  const card = Math.floor((width - spacing.lg * 2 - spacing.md) / 2);
  if (hubs.isPending) return <LoadingState />;
  if (hubs.isError) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void hubs.refetch()} />;
  }
  if (hubs.data.length === 0) return <MessageState message={t('searchpage.noHubs')} />;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.heading, styles.hubHeading]}>
        {t('searchpage.browseAll')}
      </Text>
      <View style={styles.hubs}>
        {hubs.data.map((hub) => (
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

function SearchResults({ query }: { query: string }) {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const search = useSearchQuery(query);
  const { add } = useRecentSearchActions();

  if (search.isPending) return <LoadingState />;
  if (search.isError) {
    return <MessageState message={t('errors.loadingFailed')} onRetry={() => void search.refetch()} />;
  }
  const { songs, albums, artists, playlists, users } = search.data;
  if (!songs.length && !albums.length && !artists.length && !playlists.length && !users.length) {
    return <MessageState message={t('searchpage.noResults')} />;
  }

  // Like the web: a found song opens its album.
  const openSong = (song: Song) => {
    add(song._id, 'Song');
    if (song.albumId) openAlbum(song.albumId);
  };

  return (
    <View key={query}>
      <Results
        title={t('searchpage.artists')}
        items={artists}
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
        items={songs}
        render={(song) => <SongRow key={song._id} song={song} onPress={() => openSong(song)} />}
      />
      <Results
        title={t('searchpage.albums')}
        items={albums}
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
        items={playlists}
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
        items={users}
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
  const { t } = useTranslation();
  // `moodify://search?q=…` prefills the field.
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [input, setInput] = useState(q ?? '');
  const [query, setQuery] = useState(q ?? '');
  const [focused, setFocused] = useState(false);
  const offline = useNetworkStore((s) => s.isOffline);

  const [lastParam, setLastParam] = useState(q);
  if (q !== lastParam) {
    setLastParam(q);
    setInput(q ?? '');
    setQuery(q ?? '');
  }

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
        <View style={styles.field}>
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
              }}
            />
          ) : null}
        </View>
        {focused ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => {
              setInput('');
              setQuery('');
              setFocused(false);
              TextInput.State.currentlyFocusedInput()?.blur();
            }}>
            <Text style={styles.cancel}>{t('mobile.cancel')}</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag">
        {input.trim() && query ? (
          <SearchResults query={query} />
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
    backgroundColor: colors.card,
  },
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
  pressed: { opacity: 0.6 },
});
