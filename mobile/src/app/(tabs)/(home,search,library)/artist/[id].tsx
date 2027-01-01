import { Icon, icons } from '@/components/Icon';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { listensKey } from '@moodify/shared/lib/listens';
import type { Album, Artist, DisplayItem, Song } from '@moodify/shared/types';
import { CollectionActions } from '@/components/CollectionActions';
import { CollectionTopBar, TOP_BAR_REVEAL } from '@/components/CollectionTopBar';
import { EntityCarousel } from '@/components/EntityCarousel';
import { IconButton } from '@/components/IconButton';
import { MediaRow } from '@/components/MediaRow';
import { SongRow } from '@/components/SongRow';
import { LoadingState, MessageState } from '@/components/States';
import { useArtist, useArtistFollow } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES } from '@/lib/cdn';
import { pickImageUrl } from '@/lib/images';
import { openRadio } from '@/lib/navigation';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

const albumItems = (albums: Album[]): DisplayItem[] =>
  albums.map((album) => ({ ...album, songs: [], itemType: 'album' as const }));

function ArtistContent({ artist, appearsOn }: { artist: Artist; appearsOn: Album[] }) {
  const { t, i18n } = useTranslation();
  const follow = useArtistFollow(artist._id);
  const popular = (artist.songs ?? []).slice(0, 5);
  const albums = artist.albums ?? [];
  const playing = usePlayerStore(
    (s) => s.isPlaying && popular.some((song) => song._id === s.currentSong?._id),
  );

  const context = {
    type: 'artist' as const,
    entityId: artist._id,
    entityTitle: artist.name,
    supportsSmartShuffle: false,
  };

  const play = () => {
    const { togglePlay, playAlbum } = usePlayerStore.getState();
    if (popular.length === 0) return;
    if (playing) togglePlay();
    else void playAlbum(popular, 0, context);
  };

  const playSong = (song: Song, index: number) => {
    const { currentSong, togglePlay, playAlbum } = usePlayerStore.getState();
    if (currentSong?._id === song._id) togglePlay();
    else void playAlbum(popular, index, context);
  };

  return (
    <>
      <View style={styles.hero}>
        <Image
          source={{ uri: pickImageUrl(artist.images?.length ? artist.images : DEFAULT_ARTIST_IMAGES, 640) }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
        <View style={styles.heroShade}>
          <Text style={styles.kind}>{t('pages.artist.type').toLocaleUpperCase(i18n.language)}</Text>
          <Text testID="artist-name" accessibilityRole="header" style={styles.name}>
            {artist.name}
          </Text>
        </View>
      </View>

      <View style={styles.actions}>
        <CollectionActions entityType="artist" entityId={artist._id} playing={playing} onPlay={play}>
          <Pressable
            testID="artist-follow"
            accessibilityRole="button"
            accessibilityState={{ selected: follow.isFollowed, busy: follow.isPending }}
            disabled={follow.isPending}
            onPress={follow.toggle}
            style={({ pressed }) => [
              styles.follow,
              follow.isFollowed && styles.following,
              (pressed || follow.isPending) && styles.dimmed,
            ]}>
            <Icon
              name={follow.isFollowed ? icons.following : icons.follow}
              size={18}
              color={follow.isFollowed ? colors.primary : colors.foreground}
            />
            <Text style={[styles.followText, follow.isFollowed && styles.followingText]}>
              {t(follow.isFollowed ? 'pages.artist.actions.following' : 'pages.artist.actions.follow')}
            </Text>
          </Pressable>
          <IconButton
            testID="artist-radio"
            icon={icons.radio}
            label={t('radio.artist')}
            onPress={() => openRadio('artist', artist._id)}
          />
        </CollectionActions>
      </View>

      {popular.length > 0 ? (
        <View style={styles.popular}>
          <Text accessibilityRole="header" style={styles.heading}>
            {t('pages.artist.popular')}
          </Text>
          {popular.map((song, index) => (
            <SongRow
              key={song._id}
              song={song}
              subtitle={`${(song.playCount ?? 0).toLocaleString(i18n.language)} ${t(listensKey(song.playCount ?? 0, i18n.language))}`}
              onPress={() => playSong(song, index)}
            />
          ))}
        </View>
      ) : null}

      {popular.length > 0 ? (
        <View style={styles.radio}>
          <MediaRow
            testID="artist-radio-row"
            round
            coverSize={64}
            images={artist.images?.length ? artist.images : DEFAULT_ARTIST_IMAGES}
            title={t('radio.title', { name: artist.name })}
            subtitle={t('radio.description', { name: artist.name })}
            onPress={() => openRadio('artist', artist._id)}
          />
        </View>
      ) : null}

      <EntityCarousel
        title={t('pages.artist.albums')}
        items={albumItems(albums.filter((a) => a.type === 'Album'))}
      />
      <EntityCarousel
        title={t('pages.artist.singlesAndEps')}
        items={albumItems(albums.filter((a) => a.type === 'Single' || a.type === 'EP'))}
      />
      <EntityCarousel title={t('pages.artist.appearsOn')} items={albumItems(appearsOn)} />

      {artist.bio ? (
        <View style={styles.about}>
          <Text accessibilityRole="header" style={styles.heading}>
            {t('pages.artist.about')} {artist.name}
          </Text>
          <Text style={styles.bio}>{artist.bio}</Text>
        </View>
      ) : null}
    </>
  );
}

export default function ArtistScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useArtist(id);
  const artist = query.data?.artist;
  const [scrolled, setScrolled] = useState(false);

  return (
    <View style={styles.screen}>
      {artist ? (
        <ScrollView
          testID="artist-page"
          contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + tabBar }]}
          scrollEventThrottle={32}
          onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > TOP_BAR_REVEAL)}>
          <ArtistContent artist={artist} appearsOn={query.data?.appearsOn ?? []} />
        </ScrollView>
      ) : query.isPending ? (
        <LoadingState />
      ) : (
        <MessageState message={t('pages.artist.notFound')} onRetry={() => void query.refetch()} />
      )}
      <CollectionTopBar title={artist?.name} solid={scrolled} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl },
  hero: { height: 340, backgroundColor: colors.muted },
  heroShade: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    padding: spacing.lg,
    experimental_backgroundImage: `linear-gradient(to bottom, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0.2) 40%, ${colors.background} 100%)`,
  },
  kind: { ...typography.caption, color: colors.foreground, fontWeight: '600' },
  name: { fontSize: 40, fontWeight: '700', color: colors.foreground },
  actions: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  follow: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginLeft: spacing.xs,
  },
  following: { borderColor: colors.primary },
  followText: { ...typography.label, color: colors.foreground },
  followingText: { color: colors.primary },
  dimmed: { opacity: 0.5 },
  popular: { marginTop: spacing.xl, paddingLeft: spacing.lg, paddingRight: spacing.sm },
  radio: { marginTop: spacing.xl, paddingHorizontal: spacing.lg },
  heading: { ...typography.heading, color: colors.foreground, marginBottom: spacing.sm },
  about: { marginTop: spacing.xl, paddingHorizontal: spacing.lg },
  bio: { ...typography.body, color: colors.mutedForeground },
});
