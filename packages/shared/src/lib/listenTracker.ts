/**
 * When does playback count as a listen (web and mobile). Sums how far the song
 * actually played, so seeking, pauses and buffering add nothing.
 */
const LISTEN_AFTER_SEC = 30;
/** A step back landing this close to the start is a new playthrough. */
const RESTART_WITHIN_SEC = 3;
/** Above any playback speed: a faster move is a jump, not playback. */
const MAX_RATE = 3;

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
      if (s.isPlaying && !seeked && step > 0 && step <= elapsed * MAX_RATE + 1) {
        listened += step;
      }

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
