import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Message } from '@moodify/shared/types';
import { Avatar } from '@/components/Avatar';
import { useFriendStatus } from '@/components/FriendRow';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { SharedContentCard } from '@/components/SharedContentCard';
import { LoadingState, MessageState } from '@/components/States';
import { openUser, type ShareType } from '@/lib/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';
import { colors, radius, spacing, typography } from '@/theme';
import { Glass, LIQUID_GLASS } from '@/components/Glass';

const TYPING_IDLE_MS = 2000;

const time = (date: string) => {
  const d = new Date(date);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function Bubble({ message, own }: { message: Message; own: boolean }) {
  if (message.type === 'share' && message.shareDetails) {
    const type = message.shareDetails.entityType as ShareType | 'mix';
    return (
      <View style={[styles.messageRow, own && styles.ownRow]}>
        <SharedContentCard
          type={type === 'mix' ? 'playlist' : type}
          id={message.shareDetails.entityId}
        />
      </View>
    );
  }
  return (
    <View style={[styles.messageRow, own && styles.ownRow]}>
      <View style={[styles.bubble, own ? styles.ownBubble : styles.theirBubble]}>
        <Text selectable style={styles.content}>
          {message.content}
        </Text>
        <View style={styles.meta}>
          <Text style={[styles.time, own && styles.ownTime]}>{time(message.createdAt)}</Text>
          {own ? (
            <Icon name={message.isRead ? icons.read : icons.sent} size={12} color="#ddd6fe" />
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** One conversation (web: ChatPage with a selected user). */
export default function ConversationScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const myId = useAuthStore((s) => s.user?.id);
  const partner = useChatStore((s) => s.users.find((u) => u._id === userId));
  const messages = useChatStore((s) => s.messages);
  const loading = useChatStore((s) => s.messagesLoading);
  const failed = useChatStore((s) => s.messagesError);
  const connected = useChatStore((s) => s.isConnected);
  const typing = useChatStore((s) => s.typing.has(userId));
  const unread = useChatStore((s) => s.unread.get(userId) ?? 0);
  const { isOnline, listening, ago } = useFriendStatus(partner);
  const [text, setText] = useState('');
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTyping = useCallback(() => {
    if (!typingTimer.current) return;
    clearTimeout(typingTimer.current);
    typingTimer.current = null;
    useChatStore.getState().setTyping(userId, false);
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      const store = useChatStore.getState();
      void store.fetchUsers();
      void store.openChat(userId);
      return () => {
        stopTyping();
        useChatStore.getState().closeChat(userId);
      };
    }, [userId, stopTyping]),
  );

  // Arrived while the app was in the background: read now that it is on screen.
  useEffect(() => {
    if (unread > 0 && useChatStore.getState().activeChatId === userId) {
      void useChatStore.getState().openChat(userId);
    }
  }, [unread, userId]);

  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);

  const change = (value: string) => {
    setText(value);
    if (!partner) return;
    if (!typingTimer.current) useChatStore.getState().setTyping(userId, true);
    else clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
  };

  const send = () => {
    const content = text.trim();
    if (!content || !partner) return;
    if (useChatStore.getState().sendMessage(userId, content)) {
      setText('');
      stopTyping();
    }
  };

  const status = !connected
    ? t('mobile.connecting')
    : listening
      ? [listening.songTitle, listening.artists.map((a) => a.artistName).join(', '), ago]
          .filter(Boolean)
          .join(' · ')
      : t(isOnline ? 'pages.chat.online' : 'pages.chat.offline');

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top }]}>
        <IconButton
          glass
          testID="back"
          icon={icons.back}
          label={t('mobile.back')}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
        <Pressable
          accessibilityRole="button"
          onPress={() => openUser(userId, { fromModal: true })}
          style={styles.partner}>
          <Avatar images={partner?.images} size={40} />
          <View style={styles.partnerText}>
            <Text numberOfLines={1} style={styles.name}>
              {partner?.fullName ?? ''}
            </Text>
            <Text numberOfLines={1} style={styles.status}>
              {status}
            </Text>
          </View>
        </Pressable>
      </View>

      {loading ? (
        <LoadingState />
      ) : messages.length === 0 ? (
        failed ? (
          <MessageState
            message={t('errors.loadingFailed')}
            onRetry={() => void useChatStore.getState().openChat(userId)}
          />
        ) : (
          <MessageState
            title={`${t('pages.chat.startChatting')} ${partner?.fullName ?? ''}`}
            message={t('pages.chat.noMessages')}
          />
        )
      ) : (
        <FlatList
          testID="chat-messages"
          // Inverted: opens at the newest message and stays there.
          inverted
          data={newestFirst}
          keyExtractor={(m) => m._id}
          contentContainerStyle={styles.list}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => <Bubble message={item} own={item.senderId === myId} />}
        />
      )}

      <Text style={styles.typing}>{typing ? t('mobile.typing') : ''}</Text>
      <View style={[styles.inputRow, { paddingBottom: insets.bottom + spacing.sm }]}>
        <Glass style={styles.inputGlass}>
        <TextInput
          testID="chat-input"
          value={text}
          onChangeText={change}
          editable={Boolean(partner)}
          multiline
          placeholder={t(partner ? 'pages.chat.typeMessage' : 'common.mutualFollowersRequired')}
          placeholderTextColor={colors.mutedForeground}
          selectionColor={colors.primary}
          style={styles.input}
        />
        </Glass>
        <IconButton
          glass
          tint={colors.primary}
          testID="chat-send"
          icon={icons.send}
          size={20}
          label={t('common.send')}
          disabled={!partner || !text.trim()}
          onPress={send}
          style={styles.send}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: LIQUID_GLASS ? 0 : StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  partner: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  partnerText: { flex: 1, minWidth: 0 },
  name: { ...typography.body, fontWeight: '600', color: colors.foreground },
  status: { ...typography.caption, color: colors.mutedForeground },
  list: { padding: spacing.md, gap: spacing.sm },
  messageRow: { flexDirection: 'row', justifyContent: 'flex-start' },
  ownRow: { justifyContent: 'flex-end' },
  bubble: {
    maxWidth: '82%',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: LIQUID_GLASS ? 22 : 16,
  },
  ownBubble: { backgroundColor: colors.primary },
  theirBubble: { backgroundColor: colors.secondary },
  content: { ...typography.body, fontSize: 15, color: colors.foreground },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  time: { fontSize: 11, color: colors.mutedForeground },
  ownTime: { color: '#ddd6fe' },
  typing: { ...typography.caption, color: colors.mutedForeground, paddingHorizontal: spacing.lg, height: 20 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  input: {
    ...typography.body,
    minHeight: 44,
    maxHeight: 120,
    paddingHorizontal: spacing.lg,
    paddingTop: 11,
    paddingBottom: 11,
    borderRadius: 22,
    backgroundColor: LIQUID_GLASS ? 'transparent' : colors.card,
    color: colors.foreground,
  },
  send: { borderRadius: radius.full, backgroundColor: LIQUID_GLASS ? 'transparent' : colors.primary },
  inputGlass: { flex: 1, borderRadius: 22 },
});
