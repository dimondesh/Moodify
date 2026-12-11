import type { Song } from "../types";
import type { PlayerStore } from "./playerStore";

type PeekState = Pick<
  PlayerStore,
  | "currentSong"
  | "queue"
  | "userQueue"
  | "currentIndex"
  | "repeatMode"
  | "shuffleMode"
  | "shuffleHistory"
  | "shufflePointer"
  | "playbackOrderIds"
  | "playbackPointer"
  | "autoplayEnabled"
  | "autoplayNext"
>;

/**
 * playNext() at this point hands over to autoplay (the queue ends and autoplay
 * is on): the next song is a recommendation, not known without a request.
 * Mirrors the end checks of playNext (offline skipping aside).
 */
export function willHandOverToAutoplay(state: PeekState): boolean {
  const { currentSong, queue, repeatMode } = state;
  if (!currentSong || !state.autoplayEnabled || repeatMode === "one") return false;
  if (state.userQueue.length > 0) return false;
  if (state.playbackOrderIds && state.playbackPointer >= 0) {
    return state.playbackPointer + 1 >= state.playbackOrderIds.length;
  }
  if (queue.length === 0) return false;
  if (state.shuffleMode !== "off") {
    const history = state.shuffleHistory;
    return history.length > 0 && state.shufflePointer + 1 >= history.length;
  }
  return state.currentIndex + 1 >= queue.length;
}

/**
 * The song playNext() will switch to when the current one ends, if that is
 * already known without a request (used to preload it). Mirrors playNext's
 * order: user queue, id order (large shuffled playlists), shuffle history,
 * then the linear queue. At the queue end with autoplay on it is the
 * prefetched recommendation (autoplayNext) once it arrived. Returns null when
 * the track repeats, when the recommendation isn't here yet, or when the next
 * song is only an id that is not cached in the queue yet. Offline skipping of
 * not-downloaded tracks is not modelled: callers don't preload offline.
 */
export function peekNextSong(state: PeekState): Song | null {
  const { queue, repeatMode, currentSong } = state;
  if (!currentSong || repeatMode === "one") return null;
  if (state.userQueue.length > 0) return state.userQueue[0];
  if (willHandOverToAutoplay(state)) {
    const next = state.autoplayNext;
    return next && next.forSongId === currentSong._id ? next.song : null;
  }

  // At the end, playNext hands over to autoplay when it is on (not preloadable).
  const autoplayTakesOver = state.autoplayEnabled;
  const wrap = (next: number, length: number): number | null => {
    if (next < length) return next;
    if (autoplayTakesOver || repeatMode !== "all") return null;
    return 0;
  };

  if (state.playbackOrderIds && state.playbackPointer >= 0) {
    const order = state.playbackOrderIds;
    const ptr = wrap(state.playbackPointer + 1, order.length);
    if (ptr === null) return null;
    return queue.find((s) => s._id === order[ptr]) ?? null;
  }

  if (queue.length === 0) return null;

  if (state.shuffleMode !== "off") {
    const history = state.shuffleHistory;
    if (history.length === 0) return null;
    const ptr = wrap(state.shufflePointer + 1, history.length);
    if (ptr === null) return null;
    return queue[history[ptr]] ?? null;
  }

  const index = wrap(state.currentIndex + 1, queue.length);
  if (index === null || index === state.currentIndex) return null;
  return queue[index] ?? null;
}

/**
 * Up to `count` songs after the current one in playNext's order, as far as
 * they are cached in the queue; stops at the queue's end. Used to fetch their
 * data ahead of fast skipping.
 */
export function peekUpcoming(state: PeekState, count: number): Song[] {
  const { queue, userQueue } = state;
  let rest: (Song | undefined)[];
  if (state.playbackOrderIds && state.playbackPointer >= 0) {
    const from = state.playbackPointer + 1;
    rest = state.playbackOrderIds
      .slice(from, from + count)
      .map((id) => queue.find((s) => s._id === id));
  } else if (state.shuffleMode !== "off") {
    const from = state.shufflePointer + 1;
    rest = state.shuffleHistory.slice(from, from + count).map((i) => queue[i]);
  } else {
    const from = state.currentIndex + 1;
    rest = queue.slice(from, from + count);
  }
  return [...userQueue, ...rest].filter((s): s is Song => Boolean(s)).slice(0, count);
}

/**
 * The song playPrevious() will switch to (it restarts the current one instead
 * past 3 s), if it is cached. Same order and limits as peekNextSong.
 */
export function peekPreviousSong(state: PeekState): Song | null {
  const { queue, currentSong } = state;
  if (!currentSong) return null;
  const wrap = (prev: number, length: number): number | null => {
    if (prev >= 0) return prev;
    return state.repeatMode === "all" ? length - 1 : null;
  };

  if (state.playbackOrderIds && state.playbackPointer >= 0) {
    const order = state.playbackOrderIds;
    const ptr = wrap(state.playbackPointer - 1, order.length);
    if (ptr === null) return null;
    return queue.find((s) => s._id === order[ptr]) ?? null;
  }

  if (queue.length === 0) return null;

  if (state.shuffleMode !== "off") {
    const history = state.shuffleHistory;
    const ptr = wrap(state.shufflePointer - 1, history.length);
    if (ptr === null) return null;
    return queue[history[ptr]] ?? null;
  }

  const index = wrap(state.currentIndex - 1, queue.length);
  if (index === null || index === state.currentIndex) return null;
  return queue[index] ?? null;
}
