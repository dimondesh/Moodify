import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollOffset,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getPlaylistDisplayTitle } from '@moodify/shared/lib/entityDisplay';
import { listensKey } from '@moodify/shared/lib/listens';
import { Avatar } from '@/components/Avatar';
import { CollectionTopBar } from '@/components/CollectionTopBar';
import { Cover } from '@/components/Cover';
import { MediaCard } from '@/components/MediaCard';
import { LikeButton } from '@/components/player/LikeButton';
import { SongRow } from '@/components/SongRow';
import { LoadingState, MessageState } from '@/components/States';
import { useProfile, useUserFollow } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES, DEFAULT_PLAYLIST_IMAGES } from '@/lib/cdn';
import { useTranslate } from '@/hooks/useTranslate';
import { openArtist, openPlaylist, openUserList } from '@/lib/navigation';
import { playFromList } from '@/lib/play';
import { artistNames } from '@/player/format';
import { useAuthStore } from '@/stores/useAuthStore';
import { openSongOptions } from '@/stores/useSongSheetStore';
import { colors, fadeGradient, radius, spacing, typography } from '@/theme';

const PLAYLIST_LIMIT = 10;
const CARD = 128;
const ARTIST_CARD = 104;
/** Scroll offset past which the name is under the top bar. */
const NAME_HIDDEN = 190;

function Stat({
  value,
  label,
  onPress,
  testID,
}: {
  value: number;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${value} ${label}`}
      onPress={onPress}
      style={({ pressed }) => [styles.stat, pressed && styles.pressed]}>
      <Text style={styles.statValue}>{value}</Text>
      <Text numberOfLines={1} style={styles.statLabel}>
        {label}
      </Text>
    </Pressable>
  );
}

function Carousel({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.carousel}
      contentContainerStyle={styles.carouselContent}>
      {children}
    </ScrollView>
  );
}

function Section({
  title,
  onShowAll,
  note,
  children,
}: {
  title: string;
  onShowAll?: () => void;
  note?: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {title}
        </Text>
        {onShowAll ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={onShowAll}>
            <Text style={styles.link}>{t('pages.profile.showAll')}</Text>
          </Pressable>
        ) : null}
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {children}
    </View>
  );
}

/** A user's page (web: ProfilePage, phone layout). */
export default function ProfileScreen() {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const insets = useSafeAreaInsets();
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const isMe = useAuthStore((s) => s.user?.id === userId);
  const query = useProfile(userId);
  const follow = useUserFollow(userId);
  const data = query.data;
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const offset = useScrollOffset(scrollRef);
  // The avatar shrinks away as it slides under the top bar.
  const avatarStyle = useAnimatedStyle(() => ({
    opacity: interpolate(offset.value, [0, 140], [1, 0], Extrapolation.CLAMP),
    transform: [
      { scale: interpolate(offset.value, [-120, 0, 140], [1.25, 1, 0.6], Extrapolation.CLAMP) },
    ],
  }));

  if (!data) {
    return (
      <View style={styles.screen}>
        {query.isPending ? (
          <LoadingState />
        ) : (
          <MessageState
            message={t('pages.profile.notFound')}
            onRetry={() => void query.refetch()}
          />
        )}
        <CollectionTopBar solid={false} />
      </View>
    );
  }

  const { profile, topTracksThisMonth: tracks, recentlyListenedArtists: artists } = data;
  const playlists = data.playlists ?? [];
  const accent = profile.coverAccentHex || colors.primary;
  const topTrack = isMe ? tracks[0] : undefined;
  const followingCount =
    (profile.followingUsersCount ?? 0) + (profile.followingArtistsCount ?? 0);

  return (
    <View style={styles.screen}>
      <Animated.ScrollView
        ref={scrollRef}
        testID="profile"
        contentContainerStyle={styles.content}
        scrollEventThrottle={32}
        onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > NAME_HIDDEN)}>
        <View style={[styles.header, { paddingTop: insets.top + 52 }]}>
          <View style={[styles.glow, { experimental_backgroundImage: fadeGradient(accent) }]} />
          <Animated.View style={[styles.avatar, avatarStyle]}>
            <Avatar images={profile.images} size={156} />
          </Animated.View>
          <Text accessibilityRole="header" numberOfLines={2} style={styles.name}>
            {profile.fullName}
          </Text>
          <Pressable
            testID={isMe ? 'profile-edit' : 'profile-follow'}
            accessibilityRole="button"
            accessibilityState={{ selected: data.isFollowingUser, busy: follow.isPending }}
            onPress={() => (isMe ? router.push('/edit-profile') : follow.toggle())}
            style={({ pressed }) => [
              styles.button,
              !isMe && !data.isFollowingUser && styles.buttonFilled,
              (pressed || follow.isPending) && styles.pressed,
            ]}>
            <Text
              style={[
                styles.buttonText,
                !isMe && !data.isFollowingUser && styles.buttonFilledText,
              ]}>
              {t(
                isMe
                  ? 'pages.profile.edit'
                  : data.isFollowingUser
                    ? 'pages.profile.followingButton'
                    : 'pages.profile.followButton',
              )}
            </Text>
          </Pressable>
          <View style={styles.stats}>
            <Stat
              testID="profile-followers"
              value={profile.followersCount ?? 0}
              label={t('pages.profile.followers')}
              onPress={() => openUserList(userId, 'followers')}
            />
            <Stat
              testID="profile-following"
              value={followingCount}
              label={t('pages.profile.following')}
              onPress={() => openUserList(userId, 'following')}
            />
            <Stat
              testID="profile-playlists"
              value={playlists.length}
              label={t('hubpage.playlists')}
              onPress={() => openUserList(userId, 'playlists')}
            />
          </View>
        </View>

        {topTrack ? (
          <Section
            title={t('pages.profile.topTracksThisMonth')}
            onShowAll={() =>
              router.push({ pathname: '/users/[userId]/top-tracks', params: { userId } })
            }>
            <Pressable
              testID="profile-top-track"
              accessibilityRole="button"
              accessibilityLabel={`${topTrack.title}, ${artistNames(topTrack)}`}
              onPress={() => playFromList(tracks, 0)}
              onLongPress={() => openSongOptions(topTrack)}
              style={({ pressed }) => [
                styles.hero,
                {
                  experimental_backgroundImage: `linear-gradient(135deg, ${topTrack.coverAccentHex || accent}b3 0%, ${colors.card} 85%)`,
                },
                pressed && styles.pressed,
              ]}>
              <Cover images={topTrack.images} size={96} rounded={radius.lg} />
              <View style={styles.heroText}>
                <Text style={styles.heroRank}>#1</Text>
                <Text numberOfLines={2} style={styles.heroTitle}>
                  {topTrack.title}
                </Text>
                <Text numberOfLines={1} style={styles.heroLine}>
                  {artistNames(topTrack)}
                </Text>
                <Text style={styles.heroLine}>
                  {topTrack.listenCount} {t(listensKey(topTrack.listenCount, i18n.language))}
                </Text>
              </View>
            </Pressable>
            {tracks.slice(1).map((track, index) => (
              <SongRow
                key={`${track._id}-${index}`}
                song={track}
                index={index + 2}
                right={<LikeButton song={track} size={22} />}
                onPress={() => playFromList(tracks, index + 1)}
              />
            ))}
          </Section>
        ) : null}

        {data.recentlyListenedStatus === 'ok' && artists.length > 0 ? (
          <Section
            title={t('pages.profile.recentlyListenedArtists')}
            note={
              isMe && profile.showRecentlyListenedArtists === false
                ? t('pages.profile.visibleOnlyToYou')
                : undefined
            }>
            <Carousel>
              {artists.map((artist) => (
                <MediaCard
                  key={artist._id}
                  size={ARTIST_CARD}
                  round
                  title={artist.name}
                  subtitle={t('pages.profile.artist')}
                  images={artist.images?.length ? artist.images : DEFAULT_ARTIST_IMAGES}
                  onPress={() => openArtist(artist._id)}
                />
              ))}
            </Carousel>
          </Section>
        ) : null}

        {playlists.length > 0 ? (
          <Section
            title={t('pages.profile.playlists')}
            onShowAll={
              playlists.length > PLAYLIST_LIMIT
                ? () => openUserList(userId, 'playlists')
                : undefined
            }>
            <Carousel>
              {playlists.slice(0, PLAYLIST_LIMIT).map((playlist) => (
                <MediaCard
                  key={playlist._id}
                  size={CARD}
                  title={getPlaylistDisplayTitle(playlist, i18n.language, translate)}
                  subtitle={t('sidebar.subtitle.playlist')}
                  images={playlist.images?.length ? playlist.images : DEFAULT_PLAYLIST_IMAGES}
                  onPress={() => openPlaylist(playlist._id)}
                />
              ))}
            </Carousel>
          </Section>
        ) : null}
      </Animated.ScrollView>
      <CollectionTopBar title={profile.fullName} solid={scrolled} accent={accent} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl },
  header: { alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, height: 360, opacity: 0.85 },
  avatar: { borderRadius: radius.full, boxShadow: '0 12px 32px rgba(0,0,0,0.45)' },
  name: { fontSize: 34, fontWeight: '800', color: colors.foreground, textAlign: 'center' },
  button: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  buttonFilled: { backgroundColor: colors.foreground, borderColor: colors.foreground },
  buttonText: { ...typography.label, color: colors.foreground },
  buttonFilledText: { color: colors.background },
  pressed: { opacity: 0.6 },
  stats: { alignSelf: 'stretch', flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  stat: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
  },
  statValue: { ...typography.heading, color: colors.foreground },
  statLabel: { ...typography.caption, color: colors.mutedForeground, textTransform: 'lowercase' },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginRight: spacing.sm,
    marginVertical: spacing.xs,
    borderRadius: radius.xl,
  },
  heroText: { flex: 1, minWidth: 0, gap: 2 },
  heroRank: { ...typography.label, color: colors.foreground, opacity: 0.7 },
  heroTitle: { ...typography.heading, color: colors.foreground },
  heroLine: { ...typography.caption, color: '#d4d4d8' },
  // Bleeds to both screen edges out of the section's padding.
  carousel: { marginLeft: -spacing.lg, marginRight: -spacing.sm, marginTop: spacing.xs },
  carouselContent: { paddingHorizontal: spacing.lg, gap: spacing.md },
  section: { marginTop: spacing.xl, paddingLeft: spacing.lg, paddingRight: spacing.sm },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingRight: spacing.sm,
    marginBottom: spacing.xs,
  },
  sectionTitle: { ...typography.heading, color: colors.foreground, flex: 1 },
  link: { ...typography.label, color: colors.mutedForeground },
  note: { ...typography.caption, color: colors.mutedForeground, marginBottom: spacing.xs },
});
