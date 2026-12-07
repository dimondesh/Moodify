import { useEffect } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { LoadingState, MessageState } from '@/components/States';
import { shareLink, type ShareType } from '@/lib/navigation';
import { useChatStore } from '@/stores/useChatStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Send a song, album or playlist to a friend, or share its link (web: SharePanel). */
export default function ShareScreen() {
  const { t } = useTranslation();
  const { type, id } = useLocalSearchParams<{ type: ShareType; id: string }>();
  const { users, usersLoading, usersError, fetchUsers, sendMessage } = useChatStore();

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const send = (receiverId: string) => {
    const content = `${t('common.checkOutThis')} ${type}!`;
    if (!sendMessage(receiverId, content, { entityType: type, entityId: id })) return;
    toast.show(t('common.sharedToChat'));
    router.back();
  };

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          {t('common.shareWithFriend')}
        </Text>
        <Button
          testID="share-link"
          variant="secondary"
          title={t('mobile.shareLink')}
          onPress={() => shareLink(type, id)}
        />
        <Text style={styles.divider}>{t('common.orSendToFriend')}</Text>
      </View>
      <FlatList
        data={users}
        keyExtractor={(user) => user._id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Avatar images={item.images} size={44} />
            <Text numberOfLines={1} style={styles.name}>
              {item.fullName}
            </Text>
            <Pressable
              testID={`share-send-${item._id}`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => send(item._id)}
              style={({ pressed }) => [styles.send, pressed && styles.pressed]}>
              <Text style={styles.sendText}>{t('common.send')}</Text>
            </Pressable>
          </View>
        )}
        ListEmptyComponent={
          usersLoading ? (
            <LoadingState />
          ) : usersError ? (
            <MessageState message={t('errors.loadingFailed')} onRetry={() => void fetchUsers()} />
          ) : (
            <MessageState message={t('common.noFriendsToShare')} />
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  header: { padding: spacing.lg, paddingTop: spacing.xl, gap: spacing.md },
  title: { ...typography.heading, color: colors.foreground, textAlign: 'center' },
  divider: {
    ...typography.caption,
    color: colors.mutedForeground,
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  name: { ...typography.body, color: colors.foreground, flex: 1 },
  send: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
  },
  sendText: { ...typography.label, color: colors.primaryForeground },
  pressed: { opacity: 0.6 },
});
