import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getPlaylistDisplayTitle, playlistOwnerLabel } from '@moodify/shared/lib/entityDisplay';
import { usePullRefresh } from '@/hooks/usePullRefresh';
import { Avatar } from '@/components/Avatar';
import { CollectionTopBar } from '@/components/CollectionTopBar';
import { MediaRow } from '@/components/MediaRow';
import { LikeButton } from '@/components/player/LikeButton';
import { SongRow } from '@/components/SongRow';
import { LoadingState, MessageState } from '@/components/States';
import { useProfile, useUserFollow } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES, DEFAULT_PLAYLIST_IMAGES } from '@/lib/cdn';
import { useTranslate } from '@/hooks/useTranslate';
import { openArtist, openPlaylist, openUserList } from '@/lib/navigation';
import { playFromList } from '@/lib/play';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, radius, spacing, typography } from '@/theme';

const PLAYLIST_LIMIT = 5;
const ARTIST_LIMIT = 4;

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
  const pull = usePullRefresh(query.refetch);
  const follow = useUserFollow(userId);
  const data = query.data;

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
  const playlists = profile.playlists ?? [];
  const followingCount =
    (profile.followingUsersCount ?? 0) + (profile.followingArtistsCount ?? 0);

  return (
    <View style={styles.screen}>
      <ScrollView
        testID="profile"
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            tintColor={colors.mutedForeground}
            {...pull}
          />
        }>
        <View
          style={[
            styles.header,
            {
              paddingTop: insets.top + 52,
              experimental_backgroundImage: `linear-gradient(to bottom, ${profile.coverAccentHex || colors.secondary} 0%, ${colors.background} 100%)`,
            },
          ]}>
          <Avatar images={profile.images} size={128} />
          <Text accessibilityRole="header" numberOfLines={2} style={styles.name}>
            {profile.fullName}
          </Text>
          <View style={styles.counts}>
            <Pressable
              testID="profile-followers"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => openUserList(userId, 'followers')}>
              <Text style={styles.count}>
                {profile.followersCount ?? 0} {t('pages.profile.followers')}
              </Text>
            </Pressable>
            <Pressable
              testID="profile-following"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => openUserList(userId, 'following')}>
              <Text style={styles.count}>
                {followingCount} {t('pages.profile.following')}
              </Text>
            </Pressable>
          </View>
          <Pressable
            testID={isMe ? 'profile-edit' : 'profile-follow'}
            accessibilityRole="button"
            accessibilityState={{ selected: data.isFollowingUser, busy: follow.isPending }}
            onPress={() => (isMe ? router.push('/edit-profile') : follow.toggle())}
            style={({ pressed }) => [styles.outline, (pressed || follow.isPending) && styles.pressed]}>
            <Text style={styles.outlineText}>
              {t(
                isMe
                  ? 'pages.profile.edit'
                  : data.isFollowingUser
                    ? 'pages.profile.followingButton'
                    : 'pages.profile.followButton',
              )}
            </Text>
          </Pressable>
        </View>

        {playlists.length > 0 ? (
          <Section
            title={t('pages.profile.playlists')}
            onShowAll={
              playlists.length > PLAYLIST_LIMIT
                ? () => openUserList(userId, 'playlists')
                : undefined
            }>
            {playlists.slice(0, PLAYLIST_LIMIT).map((playlist) => (
              <MediaRow
                key={playlist._id}
                title={getPlaylistDisplayTitle(playlist, i18n.language, translate)}
                subtitle={`${playlist.likes ?? 0} ${t('pages.playlist.saved')} • ${playlistOwnerLabel(playlist.owner, t('common.unknownArtist'))}`}
                images={playlist.images?.length ? playlist.images : DEFAULT_PLAYLIST_IMAGES}
                onPress={() => openPlaylist(playlist._id)}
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
            {artists.slice(0, ARTIST_LIMIT).map((artist, index) => (
              <MediaRow
                key={artist._id}
                index={index + 1}
                coverSize={48}
                round
                title={artist.name}
                subtitle={t('pages.profile.artist')}
                images={artist.images?.length ? artist.images : DEFAULT_ARTIST_IMAGES}
                onPress={() => openArtist(artist._id)}
              />
            ))}
          </Section>
        ) : null}

        {isMe && tracks.length > 0 ? (
          <Section
            title={t('pages.profile.topTracksThisMonth')}
            onShowAll={() =>
              router.push({ pathname: '/users/[userId]/top-tracks', params: { userId } })
            }>
            {tracks.map((track, index) => (
              <SongRow
                key={`${track._id}-${index}`}
                song={track}
                index={index + 1}
                right={<LikeButton song={track} size={22} />}
                onPress={() => playFromList(tracks, index)}
              />
            ))}
          </Section>
        ) : null}
      </ScrollView>
      <CollectionTopBar solid={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl },
  header: { alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  name: { ...typography.title, color: colors.foreground, textAlign: 'center' },
  counts: { flexDirection: 'row', gap: spacing.lg },
  count: { ...typography.body, fontSize: 14, color: '#d4d4d8' },
  outline: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: '#52525b',
  },
  outlineText: { ...typography.label, color: colors.foreground },
  pressed: { opacity: 0.6 },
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
