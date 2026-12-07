/** What friends are listening to: the socket's live activity and the last saved one. */
import type { User } from "../types";

export interface UserActivity {
  songId: string;
  songTitle: string;
  artists: { artistId: string; artistName: string }[];
  albumId: string;
}

const MINUTE_MS = 60_000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * MINUTE_MS;

export function hasRecentOfflineActivity(user: User): boolean {
  if (!user.lastActivity || !user.lastActivityAt) return false;
  const age = Date.now() - new Date(user.lastActivityAt).getTime();
  return age <= SEVEN_DAYS_MS;
}

export function isUserListening(
  activity: UserActivity | "Idle" | null,
): activity is UserActivity {
  return typeof activity === "object" && activity !== null;
}

export interface FriendStatus {
  /** What to show under the name; null means just online or offline. */
  track: UserActivity | null;
  /** The track is playing right now. */
  isLive: boolean;
  /** How long ago the track was listened to ("5m"); null while it plays. */
  ago: string | null;
}

/**
 * The live song, else the last one listened to. Online friends keep theirs
 * however old it is; offline ones for a week.
 */
export function getFriendStatus(
  user: User,
  onlineUsers: Set<string>,
  userActivities: Map<string, UserActivity | "Idle">,
): FriendStatus {
  const isOnline = onlineUsers.has(user._id);
  const live = isOnline ? (userActivities.get(user._id) ?? null) : null;
  if (isUserListening(live)) return { track: live, isLive: true, ago: null };

  const track =
    isOnline || hasRecentOfflineActivity(user) ? (user.lastActivity ?? null) : null;
  const ago =
    track && user.lastActivityAt
      ? formatShortRelativeTime(user.lastActivityAt)
      : null;
  return { track, isLive: false, ago };
}

/**
 * Applies a live activity change to the friends list: a song that starts or
 * stops is their last listened one as of now.
 */
export function rememberActivity(
  users: User[],
  userId: string,
  previous: UserActivity | "Idle" | undefined,
  next: UserActivity | "Idle",
): User[] {
  const track = isUserListening(next)
    ? next
    : isUserListening(previous ?? null)
      ? (previous as UserActivity)
      : null;
  if (!track) return users;
  const lastActivityAt = new Date().toISOString();
  return users.map((user) =>
    user._id === userId
      ? { ...user, lastActivity: track, lastActivityAt }
      : user,
  );
}

export function shouldShowInFriendsActivity(
  user: User,
  authUserId: string,
  onlineUsers: Set<string>,
): boolean {
  if (user._id === authUserId) return false;
  if (onlineUsers.has(user._id)) return true;
  return hasRecentOfflineActivity(user);
}

export function getFriendsActivitySortTime(
  user: User,
  onlineUsers: Set<string>,
): number {
  if (onlineUsers.has(user._id)) return Date.now();
  if (user.lastActivityAt) return new Date(user.lastActivityAt).getTime();
  return 0;
}

/** "5m", "3h", "2d", "3w". */
export function formatShortRelativeTime(date: Date | string): string | null {
  const then = new Date(date).getTime();
  if (Number.isNaN(then)) return null;

  const minutes = Math.floor((Date.now() - then) / MINUTE_MS);
  if (minutes < 1) return "1m";
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;

  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}
