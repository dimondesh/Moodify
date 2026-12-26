/**
 * Chat and friends' presence over Socket.IO: the web's useChatStore
 * (frontend/src/stores/useChatStore.ts) with the same events. Differences:
 * the app reconnects without a limit and when it comes back to the foreground,
 * and a sent message joins only the conversation it belongs to.
 */
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { create } from 'zustand';
import { fetchMessages, fetchMutualUsers, fetchUnreadCounts } from '@moodify/shared/api/chat';
import { rememberActivity, type UserActivity } from '@moodify/shared/lib/friendsActivity';
import type { Message, User } from '@moodify/shared/types';
import { SOCKET_URL } from '@/lib/config';
import i18n from '@/lib/i18n';
import { refreshSharedPlaylist, refreshSharedPlaylists } from '@/lib/playlists';
import { useConnectStore } from '@/player/useConnectStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';

interface ChatStore {
  /** Mutual follows: who can be messaged and whose activity shows. */
  users: User[];
  usersLoading: boolean;
  usersError: boolean;
  isConnected: boolean;
  onlineUsers: Set<string>;
  userActivities: Map<string, UserActivity | 'Idle'>;
  /** The open conversation's partner; its messages are in `messages`. */
  activeChatId: string | null;
  messages: Message[];
  messagesLoading: boolean;
  messagesError: boolean;
  unread: Map<string, number>;
  typing: Set<string>;
  fetchUsers: () => Promise<void>;
  openChat: (partnerId: string) => Promise<void>;
  closeChat: (partnerId: string) => void;
  /** False when there is no connection: the text should stay in the input. */
  sendMessage: (
    receiverId: string,
    content: string,
    share?: { entityType: 'song' | 'album' | 'playlist'; entityId: string },
  ) => boolean;
  setTyping: (receiverId: string, typing: boolean) => void;
}

/** Also carries the playback session (player/connect.ts). */
export const socket = io(SOCKET_URL, {
  autoConnect: false,
  path: '/socket.io/',
  transports: ['websocket'],
  upgrade: false,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 15_000,
});

const empty = () => ({
  users: [] as User[],
  usersLoading: false,
  usersError: false,
  isConnected: false,
  onlineUsers: new Set<string>(),
  userActivities: new Map<string, UserActivity | 'Idle'>(),
  activeChatId: null,
  messages: [] as Message[],
  messagesLoading: false,
  messagesError: false,
  unread: new Map<string, number>(),
  typing: new Set<string>(),
});

const token = () => useAuthStore.getState().accessToken;

function without<T>(map: Map<string, T>, key: string): Map<string, T> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

export const useChatStore = create<ChatStore>()((set, get) => {
  const markRead = (partnerId: string) => {
    socket.emit('mark_messages_as_read', { chatPartnerId: partnerId });
    set((s) => (s.unread.has(partnerId) ? { unread: without(s.unread, partnerId) } : s));
  };

  const loadMessages = async (partnerId: string) => {
    const auth = token();
    if (!auth) return;
    try {
      const messages = await fetchMessages(partnerId, auth);
      if (get().activeChatId !== partnerId) return;
      set({ messages, messagesLoading: false, messagesError: false });
      markRead(partnerId);
    } catch {
      if (get().activeChatId === partnerId) set({ messagesLoading: false, messagesError: true });
    }
  };

  const loadUnread = async () => {
    const auth = token();
    if (!auth) return;
    try {
      const unread = await fetchUnreadCounts(auth);
      const active = get().activeChatId;
      if (active) unread.delete(active);
      set({ unread });
    } catch {
      // The counts are only a badge; the next connect tries again.
    }
  };

  socket.on('connect', () => {
    set({ isConnected: true });
    emitActivity(true);
    void loadUnread();
    // Friends' last activity may have changed while the connection was down.
    if (get().users.length) void get().fetchUsers();
    // Messages sent while the connection was down.
    const active = get().activeChatId;
    if (active) void loadMessages(active);
    refreshSharedPlaylists();
  });
  // A handshake the server rejects (expired token, database hiccup) is not
  // retried by socket.io itself.
  socket.on('connect_error', () => {
    if (!socket.active) setTimeout(connect, 5000);
  });
  socket.on('disconnect', () => {
    set({ isConnected: false, onlineUsers: new Set(), userActivities: new Map(), typing: new Set() });
  });
  socket.on('users_online', (ids: string[]) => set({ onlineUsers: new Set(ids) }));
  socket.on('activities', (activities: [string, UserActivity | 'Idle'][]) =>
    set({ userActivities: new Map(activities) }),
  );
  socket.on('user_connected', (id: string) =>
    set((s) => ({ onlineUsers: new Set([...s.onlineUsers, id]) })),
  );
  socket.on('user_disconnected', (id: string) => {
    set((s) => {
      const onlineUsers = new Set(s.onlineUsers);
      onlineUsers.delete(id);
      return { onlineUsers, userActivities: without(s.userActivities, id) };
    });
    // Their last activity is saved on disconnect.
    void get().fetchUsers();
  });
  socket.on('activity_updated', ({ userId, activity }) =>
    set((s) => ({
      userActivities: new Map(s.userActivities).set(userId, activity),
      users: rememberActivity(s.users, userId, s.userActivities.get(userId), activity),
    })),
  );

  socket.on('receive_message', (message: Message) => {
    if (get().activeChatId === message.senderId && AppState.currentState === 'active') {
      set((s) => ({ messages: [...s.messages, { ...message, isRead: true }] }));
      markRead(message.senderId);
      return;
    }
    set((s) => ({
      unread: new Map(s.unread).set(message.senderId, (s.unread.get(message.senderId) ?? 0) + 1),
    }));
  });
  socket.on('message_sent', (message: Message) => {
    set((s) =>
      s.activeChatId === message.receiverId && !s.messages.some((m) => m._id === message._id)
        ? { messages: [...s.messages, message] }
        : s,
    );
  });
  socket.on('messages_marked_read', ({ chatPartnerId }) => {
    set((s) =>
      s.activeChatId === chatPartnerId
        ? {
            messages: s.messages.map((m) =>
              m.receiverId === chatPartnerId ? { ...m, isRead: true } : m,
            ),
          }
        : s,
    );
  });
  socket.on('message_error', (reason: string) => {
    toast.error(
      i18n.t(
        /mutual/i.test(reason) ? 'common.mutualFollowersRequired' : 'mobile.messageNotSent',
      ),
    );
  });
  socket.on('playlist:updated', ({ playlistId }) => void refreshSharedPlaylist(playlistId));
  socket.on('typing_started', ({ senderId }) =>
    set((s) => ({ typing: new Set([...s.typing, senderId]) })),
  );
  socket.on('typing_stopped', ({ senderId }) =>
    set((s) => {
      const typing = new Set(s.typing);
      typing.delete(senderId);
      return { typing };
    }),
  );

  return {
    ...empty(),

    fetchUsers: async () => {
      const auth = token();
      if (!auth) return;
      set({ usersLoading: get().users.length === 0, usersError: false });
      try {
        set({ users: await fetchMutualUsers(auth), usersLoading: false });
      } catch {
        set({ usersLoading: false, usersError: true });
      }
    },

    openChat: async (partnerId) => {
      const same = get().activeChatId === partnerId;
      set({
        activeChatId: partnerId,
        ...(same ? null : { messages: [], messagesLoading: true, messagesError: false }),
      });
      await loadMessages(partnerId);
    },

    closeChat: (partnerId) => {
      if (get().activeChatId === partnerId) set({ activeChatId: null, messages: [] });
    },

    sendMessage: (receiverId, content, share) => {
      const senderId = useAuthStore.getState().user?.id;
      if (!socket.connected || !senderId) {
        toast.error(i18n.t('mobile.messageNotSent'));
        return false;
      }
      socket.emit('send_message', {
        receiverId,
        senderId,
        content,
        type: share ? 'share' : 'text',
        shareDetails: share,
      });
      return true;
    },

    setTyping: (receiverId, typing) => {
      if (socket.connected) socket.emit(typing ? 'typing_started' : 'typing_stopped', { receiverId });
    },
  };
});

let sentSongId: string | null | undefined;

/** "Listening now" for friends (web: PlaybackControls): the song while it plays. */
export function emitActivity(force = false) {
  if (!socket.connected) return;
  const { currentSong, isPlaying } = usePlayerStore.getState();
  const anonymous = useAuthStore.getState().user?.isAnonymous;
  // The device that plays reports it.
  const { remote } = useConnectStore.getState();
  const songId = !anonymous && isPlaying && currentSong && !remote ? currentSong._id : null;
  if (!force && songId === sentSongId) return;
  sentSongId = songId;
  socket.emit('update_activity', { songId });
}

function connect() {
  const auth = token();
  if (!auth || socket.active) return;
  socket.auth = { token: auth };
  socket.connect();
}

/** Keeps the socket following the session and the player. Call once at app start. */
export function startChat(): () => void {
  const unsubAuth = useAuthStore.subscribe((s, prev) => {
    if (s.accessToken === prev.accessToken) return;
    if (!s.accessToken) {
      socket.disconnect();
      useChatStore.setState(empty());
      return;
    }
    // A refreshed token only matters for the next handshake: reconnecting now
    // would race the server's disconnect handler, which drops users by id.
    socket.auth = { token: s.accessToken };
    connect();
  });
  const unsubPlayer = usePlayerStore.subscribe(() => emitActivity());
  const unsubConnect = useConnectStore.subscribe(() => emitActivity());
  // iOS drops the socket of a suspended app.
  const appState = AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    // Emitting also makes socket.io notice a connection that died in the
    // background and reconnect it, instead of waiting for the ping timeout.
    if (socket.connected) emitActivity(true);
    else connect();
  });
  connect();
  return () => {
    unsubAuth();
    unsubPlayer();
    unsubConnect();
    appState.remove();
    socket.disconnect();
  };
}

export const selectUnreadTotal = (s: ChatStore) =>
  [...s.unread.values()].reduce((sum, count) => sum + count, 0);
