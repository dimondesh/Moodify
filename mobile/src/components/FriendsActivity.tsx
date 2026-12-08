import { useEffect, useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  getFriendsActivitySortTime,
  shouldShowInFriendsActivity,
} from '@moodify/shared/lib/friendsActivity';
import type { User } from '@moodify/shared/types';
import { openAlbum, openArtist, openUser } from '@/lib/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';
import { closeDrawer, useDrawerStore } from '@/stores/useDrawerStore';
import { colors, spacing, typography } from '@/theme';
import { FriendRow, useFriendStatus } from './FriendRow';

/** The page opens in the tab stacks: slide back while it comes in. */
function leave(open: () => void) {
  closeDrawer();
  open();
}

function ActivityRow({ user }: { user: User }) {
  const { t } = useTranslation();
  const { listening } = useFriendStatus(user);
  return (
    <FriendRow
      testID={`friend-${user._id}`}
      user={user}
      idleLabel={t('friendsActivity.idle')}
      onPress={() => leave(() => openUser(user._id))}
      details={
        listening ? (
          <View style={styles.links}>
            <Pressable
              accessibilityRole="link"
              hitSlop={4}
              onPress={() => leave(() => openAlbum(listening.albumId))}>
              <Text numberOfLines={1} style={styles.link}>
                {listening.songTitle}
              </Text>
            </Pressable>
            <Text numberOfLines={1} style={styles.artist}>
              {listening.artists.map((artist, index) => (
                <Text key={artist.artistId} onPress={() => leave(() => openArtist(artist.artistId))}>
                  {index > 0 ? ', ' : ''}
                  {artist.artistName}
                </Text>
              ))}
            </Text>
          </View>
        ) : undefined
      }
    />
  );
}

/** Friends' activity inside the account drawer (web: FriendsActivity sidebar). */
export function FriendsActivity() {
  const { t } = useTranslation();
  const open = useDrawerStore((s) => s.open);
  const myId = useAuthStore((s) => s.user?.id ?? '');
  const { users, usersLoading, usersError, onlineUsers, fetchUsers } = useChatStore();

  // Fresh "last played" each time the drawer opens.
  useEffect(() => {
    if (open) void fetchUsers();
  }, [open, fetchUsers]);

  const visible = useMemo(
    () =>
      users
        .filter((u) => shouldShowInFriendsActivity(u, myId, onlineUsers))
        .sort(
          (a, b) =>
            Number(onlineUsers.has(b._id)) - Number(onlineUsers.has(a._id)) ||
            getFriendsActivitySortTime(b, onlineUsers) -
              getFriendsActivitySortTime(a, onlineUsers) ||
            a.fullName.localeCompare(b.fullName),
        ),
    [users, myId, onlineUsers],
  );

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {t('friendsActivity.title')}
      </Text>
      <ScrollView testID="friends-activity" showsVerticalScrollIndicator={false}>
        {visible.map((user) => (
          <ActivityRow key={user._id} user={user} />
        ))}
        {visible.length > 0 ? null : usersLoading ? (
          <ActivityIndicator color={colors.mutedForeground} style={styles.state} />
        ) : usersError ? (
          <Pressable accessibilityRole="button" onPress={() => void fetchUsers()}>
            <Text style={styles.empty}>{t('errors.loadingFailed')}</Text>
          </Pressable>
        ) : (
          <Text style={styles.empty}>{t('friendsActivity.noFriends')}</Text>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    flex: 1,
    marginTop: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  heading: { ...typography.label, color: colors.mutedForeground, marginBottom: spacing.xs },
  state: { marginTop: spacing.lg },
  empty: { ...typography.caption, color: colors.mutedForeground, paddingVertical: spacing.sm },
  links: { alignItems: 'flex-start', gap: 2 },
  link: { ...typography.caption, fontWeight: '600', color: colors.foreground },
  artist: { ...typography.caption, color: colors.mutedForeground },
});
