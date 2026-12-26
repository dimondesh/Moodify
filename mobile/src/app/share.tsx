import { useEffect, useMemo, useRef, useState } from 'react';
import { Clipboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  filterFriends,
  SHARE_MESSAGE_MAX,
  SHARE_SEARCH_FROM,
  shareWithFriends,
  sortByRecentShares,
} from '@moodify/shared/lib/share';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { Sheet, SheetHeader } from '@/components/Sheet';
import { LoadingState, MessageState } from '@/components/States';
import { useSharedEntity } from '@/hooks/useSharedEntity';
import { shareLink, shareUrl, type ShareType } from '@/lib/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import { socket, useChatStore } from '@/stores/useChatStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Send a song, album or playlist to friends, or share its link (web: ShareDialog). */
export default function ShareSheet() {
  const { t } = useTranslation();
  const { type, id } = useLocalSearchParams<{ type: ShareType; id: string }>();
  const { users, usersLoading, usersError, fetchUsers } = useChatStore();
  const userId = useAuthStore((s) => s.user?.id ?? '');
  const { entity, title, subtitle } = useSharedEntity(type, id);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const friends = useMemo(() => sortByRecentShares(users, userId), [users, userId]);
  const shown = filterFriends(friends, query);

  const toggle = (friendId: string) =>
    setSelected((ids) =>
      ids.includes(friendId) ? ids.filter((i) => i !== friendId) : [...ids, friendId],
    );

  const copy = () => {
    // React Native's own, deprecated but still there: a module would need a native rebuild.
    Clipboard.setString(shareUrl(type, id));
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  const send = async () => {
    if (sending) return;
    setSending(true);
    const failed = await shareWithFriends(socket, {
      userId,
      friendIds: selected,
      type,
      id,
      message,
    });
    setSending(false);
    if (failed.length) {
      setSelected(failed);
      toast.error(t(failed.length < selected.length ? 'share.failedSome' : 'share.failed'));
      return;
    }
    toast.show(t('share.sent'));
    router.back();
  };

  return (
    <Sheet>
      <SheetHeader images={entity?.images} title={title || ' '} subtitle={subtitle || ' '} />

      {friends.length > SHARE_SEARCH_FROM ? (
        <View collapsable={false} style={styles.search}>
          <TextInput
            testID="share-search"
            value={query}
            onChangeText={setQuery}
            placeholder={t('share.search')}
            placeholderTextColor={colors.mutedForeground}
            selectionColor={colors.primary}
            autoCorrect={false}
            clearButtonMode="while-editing"
            style={styles.input}
          />
        </View>
      ) : null}

      {/* Not flattened: a ScrollView right under the sheet's root is taken by
          react-native-screens for the sheet's own and moved to the top. */}
      <View collapsable={false} style={styles.friends}>
        {shown.length > 0 ? (
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.row}>
            {shown.map((user) => {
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
        ) : friends.length > 0 ? (
          <Text style={styles.empty}>{t('share.noMatches')}</Text>
        ) : usersLoading ? (
          <LoadingState />
        ) : usersError ? (
          <MessageState message={t('errors.loadingFailed')} onRetry={() => void fetchUsers()} />
        ) : (
          <Text style={styles.empty}>{t('share.noFriends')}</Text>
        )}
      </View>

      <View collapsable={false} style={styles.action}>
        {selected.length > 0 ? (
          <>
            <TextInput
              testID="share-message"
              value={message}
              onChangeText={setMessage}
              maxLength={SHARE_MESSAGE_MAX}
              placeholder={t('share.message')}
              accessibilityLabel={t('share.message')}
              placeholderTextColor={colors.mutedForeground}
              selectionColor={colors.primary}
              style={styles.input}
            />
            <Button
              testID="share-submit"
              title={
                selected.length > 1 ? `${t('common.send')} · ${selected.length}` : t('common.send')
              }
              loading={sending}
              onPress={() => void send()}
            />
          </>
        ) : (
          <View style={styles.links}>
            <View style={styles.copy}>
              <Button
                testID="share-copy"
                variant="secondary"
                icon={
                  <Icon
                    name={copied ? icons.check : icons.link}
                    size={18}
                    color={colors.primaryForeground}
                  />
                }
                title={t(copied ? 'share.copied' : 'share.copyLink')}
                onPress={copy}
              />
            </View>
            <Button
              testID="share-link"
              variant="secondary"
              title={t('share.more')}
              onPress={() => shareLink(type, id)}
            />
          </View>
        )}
      </View>
    </Sheet>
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
  empty: { ...typography.caption, color: colors.mutedForeground, textAlign: 'center', paddingHorizontal: spacing.xl },
  search: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  input: {
    ...typography.body,
    minHeight: 44,
    paddingVertical: 0,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    color: colors.foreground,
  },
  action: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  links: { flexDirection: 'row', gap: spacing.sm },
  copy: { flex: 1 },
  pressed: { opacity: 0.6 },
});
