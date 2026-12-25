/**
 * AutoMix analysis per song: a plan needs the current and the next song's.
 *
 * - In memory for the app run (one promise per song), and wherever the app
 *   keeps them (`read` / `write`).
 * - Requests are batched: ids asked for in the same moment go out as one
 *   GET /api/songs/mix?ids= (at most MAX_BATCH per request).
 * Songs with no analysis aren't written (one may come later); offline with
 * nothing kept there is no plan (AutoMix falls back to the crossfade).
 */
import { fetchSongMixes, type SongMixAnalysis } from '../api/music';

const MAX_BATCH = 20;

export interface MixCachePlatform {
  isOffline(): boolean;
  /** Sync: the ids asked for together then reach the same batch. */
  read?(songId: string): SongMixAnalysis | null;
  write?(mix: SongMixAnalysis): void;
  /** When the API has none (dev). */
  fallback?(songId: string): SongMixAnalysis | null;
}

type Waiter = { resolve: (mix: SongMixAnalysis | null) => void; reject: (e: unknown) => void };

export function createMixCache({ isOffline, read, write, fallback }: MixCachePlatform) {
  const cache = new Map<string, Promise<SongMixAnalysis | null>>();
  const pending = new Map<string, Waiter[]>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    flushTimer = null;
    const ids = [...pending.keys()];
    for (let i = 0; i < ids.length; i += MAX_BATCH) {
      const chunk = ids.slice(i, i + MAX_BATCH);
      const waiters = new Map(chunk.map((id) => [id, pending.get(id) ?? []]));
      for (const id of chunk) pending.delete(id);
      fetchSongMixes(chunk).then(
        (mixes) => {
          const byId = new Map(mixes.map((m) => [m.songId, m]));
          for (const [id, list] of waiters) {
            const mix = byId.get(id) ?? null;
            if (mix) write?.(mix);
            for (const w of list) w.resolve(mix);
          }
        },
        (e) => {
          for (const list of waiters.values()) for (const w of list) w.reject(e);
        },
      );
    }
  };

  const request = (songId: string) =>
    new Promise<SongMixAnalysis | null>((resolve, reject) => {
      const list = pending.get(songId);
      if (list) list.push({ resolve, reject });
      else pending.set(songId, [{ resolve, reject }]);
      // Same tick: the ids asked for together (current + upcoming) share a request.
      flushTimer ??= setTimeout(flush, 0);
    });

  return (songId: string): Promise<SongMixAnalysis | null> => {
    const hit = cache.get(songId);
    if (hit) return hit;
    const none = () => fallback?.(songId) ?? null;
    const saved = read?.(songId) ?? null;
    // Offline and not kept: asked again once online (not kept as "none").
    if (!saved && isOffline()) return Promise.resolve(none());
    const load = saved
      ? Promise.resolve(saved)
      : request(songId)
          .then((mix) => mix ?? none())
          .catch((e) => {
            // A failed request is tried again next time (not cached as "no analysis").
            cache.delete(songId);
            console.warn('[player] mix analysis request failed', e);
            return none();
          });
    cache.set(songId, load);
    return load;
  };
}
