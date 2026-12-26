/** Sharing a song, album or playlist: its link, and sending it to friends in chat. */
import { getStorage } from "../storage";

const PATHS = { song: "track", album: "albums", playlist: "playlists" } as const;
export type ShareType = keyof typeof PATHS;

export const sharePath = (type: ShareType, id: string) =>
  `/${PATHS[type]}/${id}`;

/** The search shows only with more friends than this. */
export const SHARE_SEARCH_FROM = 8;
export const SHARE_MESSAGE_MAX = 500;

const RECENT_MAX = 30;
const recentKey = (userId: string) => `moodify-share-recent:${userId}`;

function readRecent(userId: string): string[] {
  try {
    const saved = JSON.parse(getStorage()?.getItem(recentKey(userId)) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function rememberRecent(userId: string, friendIds: string[]) {
  const recent = readRecent(userId).filter((id) => !friendIds.includes(id));
  try {
    getStorage()?.setItem(
      recentKey(userId),
      JSON.stringify([...friendIds, ...recent].slice(0, RECENT_MAX)),
    );
  } catch {
    // Only the order of friends depends on it.
  }
}

/** Those the user shared with last come first, the rest keep their order. */
export function sortByRecentShares<T extends { _id: string }>(
  friends: T[],
  userId: string,
): T[] {
  const recent = readRecent(userId);
  const rank = (friend: T) => {
    const index = recent.indexOf(friend._id);
    return index < 0 ? recent.length : index;
  };
  return [...friends].sort((a, b) => rank(a) - rank(b));
}

export function filterFriends<T extends { fullName: string }>(
  friends: T[],
  query: string,
): T[] {
  const text = query.trim().toLowerCase();
  return text
    ? friends.filter((friend) => friend.fullName.toLowerCase().includes(text))
    : friends;
}

/** The part of a socket.io socket used here. */
interface ShareSocket {
  connected: boolean;
  timeout(ms: number): {
    emitWithAck(event: string, data: unknown): Promise<unknown>;
  };
}

const ANSWER_TIMEOUT_MS = 8000;

/**
 * Sends the card to every friend, then the message as a text of its own (cards
 * show no text, also in the installed versions). Returns the ids it did not reach.
 */
export async function shareWithFriends(
  socket: ShareSocket,
  {
    userId,
    friendIds,
    type,
    id,
    message,
  }: {
    userId: string;
    friendIds: string[];
    type: ShareType;
    id: string;
    message: string;
  },
): Promise<string[]> {
  const send = async (data: Record<string, unknown>) => {
    // Without a connection socket.io would keep it and send it later.
    if (!socket.connected) throw new Error("Not connected");
    const answer = (await socket
      .timeout(ANSWER_TIMEOUT_MS)
      .emitWithAck("send_message", data)) as { ok?: boolean; error?: string };
    if (!answer?.ok) throw new Error(answer?.error);
  };

  const text = message.trim();
  const results = await Promise.allSettled(
    friendIds.map(async (receiverId) => {
      await send({
        receiverId,
        content: `Shared a ${type}`,
        type: "share",
        shareDetails: { entityType: type, entityId: id },
      });
      if (text) await send({ receiverId, content: text, type: "text" });
    }),
  );
  const failed = friendIds.filter((_, i) => results[i].status === "rejected");
  const reached = friendIds.filter((friendId) => !failed.includes(friendId));
  if (reached.length) rememberRecent(userId, reached);
  return failed;
}
