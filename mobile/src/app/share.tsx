import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { SheetHeader, sheetStyles } from '@/components/Sheet';
import { LoadingState, MessageState } from '@/components/States';
import { useSharedEntity } from '@/hooks/useSharedEntity';
import { shareLink, type ShareType } from '@/lib/navigation';
import { useChatStore } from '@/stores/useChatStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Send a song, album or playlist to friends, or share its link (web: SharePanel). */
export default function ShareSheet() {
  const { t } = useTranslation();
  const { type, id } = useLocalSearchParams<{ type: ShareType; id: string }>();
  const { users, usersLoading, usersError, fetchUsers, sendMessage } = useChatStore();
  const { entity, title, subtitle } = useSharedEntity(type, id);
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const toggle = (userId: string) =>
    setSelected((ids) =>
      ids.includes(userId) ? ids.filter((i) => i !== userId) : [...ids, userId],
    );

  const send = () => {
    const content = `${t('common.checkOutThis')} ${type}!`;
    const sent = selected.filter((userId) =>
      sendMessage(userId, content, { entityType: type, entityId: id }),
    );
    if (!sent.length) return;
    toast.show(t('common.sharedToChat'));
    router.back();
  };

  return (
    <View style={sheetStyles.sheet}>
      <SheetHeader images={entity?.images} title={title || ' '} subtitle={subtitle || ' '} />

      {/* Not flattened: a ScrollView right under the sheet's root is taken by
          react-native-screens for the sheet's own and moved to the top. */}
      <View collapsable={false} style={styles.friends}>
        {users.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.row}>
            {users.map((user) => {
              const checked = selected.includes(user._id);
              return (
                <Pressable
                  key={user._id}
                  testID={`share-send-${user._id}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={user.fullName}
                  onPress={() => toggle(user._id)}
                  style={({ pressed }) => [styles.friend, pressed && styles.pressed]}>
                  <View style={[styles.ring, checked && styles.ringChecked]}>
                    <Avatar images={user.images} size={56} />
                    {checked ? (
                      <View style={styles.check}>
                        <Icon name={icons.check} size={14} color={colors.primaryForeground} />
                      </View>
                    ) : null}
                  </View>
                  <Text numberOfLines={1} style={styles.name}>
                    {user.fullName}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : usersLoading ? (
          <LoadingState />
        ) : usersError ? (
          <MessageState message={t('errors.loadingFailed')} onRetry={() => void fetchUsers()} />
        ) : (
          <Text style={styles.empty}>{t('common.noFriendsToShare')}</Text>
        )}
      </View>

      <View style={styles.action}>
        {selected.length > 0 ? (
          <Button testID="share-submit" title={t('common.send')} onPress={send} />
        ) : (
          <Button
            testID="share-link"
            variant="secondary"
            title={t('mobile.shareLink')}
            onPress={() => shareLink(type, id)}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Fixed height: the sheet must not jump when the friends arrive.
  friends: { height: 108, justifyContent: 'center' },
  row: { paddingHorizontal: spacing.lg, gap: spacing.md },
  friend: { width: 72, alignItems: 'center', gap: spacing.xs },
  ring: { padding: 2, borderWidth: 2, borderColor: 'transparent', borderRadius: radius.full },
  ringChecked: { borderColor: colors.primary },
  check: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.primary,
  },
  name: { ...typography.caption, color: colors.foreground },
  empty: { ...typography.caption, color: colors.mutedForeground, textAlign: 'center' },
  action: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  pressed: { opacity: 0.6 },
});
