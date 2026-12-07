import { useCallback, useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  getFriendsActivitySortTime,
  shouldShowInFriendsActivity,
} from '@moodify/shared/lib/friendsActivity';
import type { User } from '@moodify/shared/types';
import { FriendRow, useFriendStatus } from '@/components/FriendRow';
import { StackHeader } from '@/components/StackHeader';
import { LoadingState, MessageState } from '@/components/States';
import { openAlbum, openArtist, openUser } from '@/lib/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';
import { colors, spacing, typography } from '@/theme';

function ActivityRow({ user }: { user: User }) {
  const { t } = useTranslation();
  const { listening } = useFriendStatus(user);
  return (
    <FriendRow
      testID={`friend-${user._id}`}
      user={user}
      idleLabel={t('friendsActivity.idle')}
      onPress={() => openUser(user._id)}
      details={
        listening ? (
          <View style={styles.links}>
            <Pressable
              accessibilityRole="link"
              hitSlop={4}
              onPress={() => openAlbum(listening.albumId)}>
              <Text numberOfLines={1} style={styles.link}>
                {listening.songTitle}
              </Text>
            </Pressable>
            <Text numberOfLines={1} style={styles.artist}>
              {listening.artists.map((artist, index) => (
                <Text key={artist.artistId} onPress={() => openArtist(artist.artistId)}>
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

/** Friends' activity (web: FriendsActivity sidebar). */
export default function FriendsScreen() {
  const { t } = useTranslation();
  const myId = useAuthStore((s) => s.user?.id ?? '');
  const { users, usersLoading, usersError, onlineUsers, fetchUsers } = useChatStore();

  useFocusEffect(
    useCallback(() => {
      void fetchUsers();
    }, [fetchUsers]),
  );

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
    <View style={styles.screen}>
      <StackHeader title={t('friendsActivity.title')} />
      {usersLoading ? (
        <LoadingState />
      ) : (
        <FlatList
          testID="friends-activity"
          data={visible}
          keyExtractor={(user) => user._id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => <ActivityRow user={item} />}
          ListEmptyComponent={
            usersError ? (
              <MessageState message={t('errors.loadingFailed')} onRetry={() => void fetchUsers()} />
            ) : (
              <MessageState message={t('friendsActivity.noFriends')} />
            )
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  links: { alignItems: 'flex-start', gap: 2 },
  link: { ...typography.caption, fontWeight: '600', color: colors.foreground },
  artist: { ...typography.caption, color: colors.mutedForeground },
});
