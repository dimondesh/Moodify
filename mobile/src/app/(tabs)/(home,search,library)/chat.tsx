import { useCallback, useMemo } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { User } from '@moodify/shared/types';
import { FriendRow, useFriendStatus } from '@/components/FriendRow';
import { StackHeader } from '@/components/StackHeader';
import { LoadingState, MessageState } from '@/components/States';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';
import { colors, spacing } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

function ChatRow({ user }: { user: User }) {
  const { t } = useTranslation();
  const { isOnline } = useFriendStatus(user);
  const unread = useChatStore((s) => s.unread.get(user._id) ?? 0);
  return (
    <FriendRow
      testID={`chat-user-${user._id}`}
      user={user}
      idleLabel={t(isOnline ? 'pages.chat.online' : 'pages.chat.offline')}
      unread={unread}
      onPress={() =>
        router.push({ pathname: '/conversation/[userId]', params: { userId: user._id } })
      }
    />
  );
}

/** Conversations list (web: ChatPage's UsersList). */
export default function ChatListScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const myId = useAuthStore((s) => s.user?.id);
  const { users, usersLoading, usersError, onlineUsers, fetchUsers } = useChatStore();

  useFocusEffect(
    useCallback(() => {
      void fetchUsers();
    }, [fetchUsers]),
  );

  const sorted = useMemo(
    () =>
      users
        .filter((u) => u._id !== myId)
        .sort(
          (a, b) =>
            Number(onlineUsers.has(b._id)) - Number(onlineUsers.has(a._id)) ||
            a.fullName.localeCompare(b.fullName),
        ),
    [users, onlineUsers, myId],
  );

  return (
    <View style={styles.screen}>
      <StackHeader title={t('pages.chat.title')} />
      {usersLoading ? (
        <LoadingState />
      ) : (
        <FlatList
          testID="chat-users"
          data={sorted}
          keyExtractor={(user) => user._id}
          contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
          renderItem={({ item }) => <ChatRow user={item} />}
          ListEmptyComponent={
            usersError ? (
              <MessageState message={t('errors.loadingFailed')} onRetry={() => void fetchUsers()} />
            ) : (
              <MessageState message={t('pages.chat.noUsers')} />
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
});
