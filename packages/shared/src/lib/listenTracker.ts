/**
 * When does playback count as a listen (web and mobile). Sums how far the song
 * actually played, so seeking, pauses and buffering add nothing.
 */
const LISTEN_AFTER_SEC = 30;
/** A step back landing this close to the start is a new playthrough. */
const RESTART_WITHIN_SEC = 3;
/** Above any playback speed: a faster move is a jump, not playback. */
const MAX_RATE = 3;

/** Seconds of the song this step played: 0 for a pause, a seek or a jump. */
function playedSec(step: number, elapsed: number, isPlaying: boolean, seeked: boolean): number {
  return isPlaying && !seeked && step > 0 && step <= elapsed * MAX_RATE + 1 ? step : 0;
}

export type ListenSample = {
  songId: string;
  /** Position in the song, seconds. */
  position: number;
  duration: number;
  isPlaying: boolean;
  /** The store's counter of user seeks. */
  seekVersion: number;
  /** False (guest, offline): keep counting, record once it turns true. */
  canRecord: boolean;
};

export function createListenTracker(now: () => number = Date.now) {
  let songId: string | null = null;
  let seekVersion = 0;
  let position = 0;
  let at = 0;
  let listened = 0;
  let recorded = false;

  return {
    /** Feed every position update; true means "record a listen now". */
    update(s: ListenSample): boolean {
      const time = now();
      const sameSong = s.songId === songId;
      const step = s.position - position;
      const elapsed = (time - at) / 1000;
      const seeked = s.seekVersion !== seekVersion;
      songId = s.songId;
      seekVersion = s.seekVersion;
      position = s.position;
      at = time;

      if (!sameSong) {
        listened = 0;
        recorded = false;
        return false;
      }
      // Repeat one, "previous" or a replay: the next listen starts from zero.
      if (recorded && step < 0 && s.position < RESTART_WITHIN_SEC) {
        listened = 0;
        recorded = false;
      }
      listened += playedSec(step, elapsed, s.isPlaying, seeked);

      const needed = s.duration > 0 ? Math.min(LISTEN_AFTER_SEC, s.duration / 2) : LISTEN_AFTER_SEC;
      if (recorded || !s.canRecord || !s.isPlaying || listened < needed) return false;
      recorded = true;
      return true;
    },
    /** The request failed: the next update asks to record again. */
    failed(id: string) {
      if (id === songId) recorded = false;
    },
  };
}

export type PlayContext = { type: string; entityId?: string | null } | null;

export type PlayEvent = {
  songId: string;
  /** Seconds of the song actually played. */
  listenedSec: number;
  /**
   * The user switched away; false for a track end or a mix transition. The
   * server decides from this and listenedSec whether it was a skip.
   */
  manual: boolean;
  context: PlayContext;
};

export type PlaySample = {
  songId: string;
  position: number;
  isPlaying: boolean;
  seekVersion: number;
  context: PlayContext;
};

/**
 * One event per playthrough, returned when it is over: on a song change, or on
 * `end()`. A song that never played gives none.
 */
export function createPlayTracker(now: () => number = Date.now) {
  let songId: string | null = null;
  let context: PlayContext = null;
  let seekVersion = 0;
  let position = 0;
  let at = 0;
  let listened = 0;
  /** The player is about to leave this song by itself (crossfade, AutoMix). */
  let automatic = false;
  /** Already reported by end(): nothing counts until it starts over. */
  let ended = false;

  const take = (manual: boolean): PlayEvent | null =>
    songId && listened > 0
      ? { songId, listenedSec: Math.round(listened * 10) / 10, manual, context }
      : null;

  return {
    /** Feed every position update; a result is a finished play to report. */
    update(s: PlaySample): PlayEvent | null {
      const time = now();
      const step = s.position - position;
      const elapsed = (time - at) / 1000;
      const seeked = s.seekVersion !== seekVersion;
      seekVersion = s.seekVersion;
      position = s.position;
      at = time;

      if (s.songId !== songId) {
        const event = take(!automatic);
        songId = s.songId;
        context = s.context;
        listened = 0;
        automatic = false;
        ended = false;
        return event;
      }
      if (ended) {
        // Repeat one or a replay: a new playthrough.
        if (step < 0 && s.position < RESTART_WITHIN_SEC) {
          ended = false;
          context = s.context;
        }
        return null;
      }
      listened += playedSec(step, elapsed, s.isPlaying, seeked);
      return null;
    },
    /** A crossfade or AutoMix is about to switch songs. */
    auto(id: string) {
      if (id === songId) automatic = true;
    },
    /** The track played to its end: report it now (the queue may stop here). */
    end(): PlayEvent | null {
      if (ended) return null;
      const event = take(false);
      ended = true;
      automatic = false;
      listened = 0;
      return event;
    },
  };
}
