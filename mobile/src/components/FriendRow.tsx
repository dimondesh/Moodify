import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { getFriendStatus } from '@moodify/shared/lib/friendsActivity';
import type { User } from '@moodify/shared/types';
import { useChatStore } from '@/stores/useChatStore';
import { colors, spacing, typography } from '@/theme';
import { Avatar } from './Avatar';
import { Badge } from './Badge';
import { Icon, icons } from './Icon';

/** The friend's presence and what they play or played last. */
export function useFriendStatus(user: User | undefined) {
  const isOnline = useChatStore((s) => (user ? s.onlineUsers.has(user._id) : false));
  const onlineUsers = useChatStore((s) => s.onlineUsers);
  const userActivities = useChatStore((s) => s.userActivities);
  const status = user ? getFriendStatus(user, onlineUsers, userActivities) : null;
  return {
    isOnline,
    listening: status?.track ?? null,
    isLive: status?.isLive ?? false,
    ago: status?.ago ?? null,
  };
}

/** A mutual follow in the chat list and in friends' activity. */
export function FriendRow({
  user,
  idleLabel,
  unread = 0,
  onPress,
  details,
  testID,
}: {
  user: User;
  /** Shown when there is no song. */
  idleLabel: string;
  unread?: number;
  onPress: () => void;
  /** Replaces the status line (friends' activity links the song and artists). */
  details?: ReactNode;
  testID?: string;
}) {
  const { t } = useTranslation();
  const { isOnline, listening, isLive, ago } = useFriendStatus(user);

  return (
    <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${user.fullName}, ${t(isOnline ? 'pages.chat.online' : 'pages.chat.offline')}`}
        onPress={onPress}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <Avatar images={user.images} size={48} online={isOnline} />
        <View style={styles.text}>
          <View style={styles.line}>
            <Text numberOfLines={1} style={styles.name}>
              {user.fullName}
            </Text>
            {isLive ? (
              <Icon name={icons.instrumental} size={14} color={colors.primary} />
            ) : null}
          </View>
          {details ?? (
            <Text numberOfLines={1} style={styles.status}>
              {listening
                ? [listening.songTitle, listening.artists.map((a) => a.artistName).join(', ')]
                    .filter(Boolean)
                    .join(' · ')
                : idleLabel}
            </Text>
          )}
        </View>
        {ago ? <Text style={styles.ago}>{ago}</Text> : null}
        <Badge count={unread} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  pressed: { opacity: 0.6 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { ...typography.body, color: colors.foreground, flexShrink: 1 },
  status: { ...typography.caption, color: colors.mutedForeground },
  ago: { ...typography.caption, fontSize: 11, color: colors.mutedForeground },
});
