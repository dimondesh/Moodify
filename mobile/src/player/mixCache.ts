/**
 * AutoMix analysis per song: a plan needs the current and the next song's.
 *
 * - In memory for the app run (one promise per song).
 * - On disk (the cache dir, `mix/<id>.json`): an analysis doesn't change, so a
 *   song heard before needs no request, offline too. Kept MIX_DISK_TTL_MS,
 *   then asked again (a re-analysis replaces it). The OS may clear the dir.
 * - Requests are batched: ids asked for in the same moment go out as one
 *   GET /api/songs/mix?ids= (at most MAX_BATCH per request).
 * Songs with no analysis aren't kept on disk (one may come later); offline
 * with nothing on disk there is no plan (AutoMix falls back to the crossfade).
 *
 * Dev: songs not analysed in the database yet can be given an analysis from
 * the local analyzer with `node mobile/scripts/dev-mix.mjs <songId>…`, which
 * writes it to the simulator app's Documents/devmix/<id>.json; used only in
 * __DEV__ and only when the API has none.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { fetchSongMixes, type SongMixAnalysis } from '@moodify/shared/api/music';
import { isOffline } from '@/offline/network';

const MAX_BATCH = 20;
const MIX_DISK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const cache = new Map<string, Promise<SongMixAnalysis | null>>();

function devMix(songId: string): SongMixAnalysis | null {
  if (!__DEV__) return null;
  try {
    const file = new File(new Directory(Paths.document, 'devmix'), `${songId}.json`);
    if (!file.exists) return null;
    const data = JSON.parse(file.textSync()) as SongMixAnalysis;
    return { ...data, songId };
  } catch {
    return null;
  }
}

// --- Disk ---
let diskDir: Directory | null = null;
function mixDir(): Directory {
  if (!diskDir) {
    diskDir = new Directory(Paths.cache, 'mix');
    diskDir.create({ idempotent: true, intermediates: true });
  }
  return diskDir;
}

/** Sync (a few KB): the ids asked for together then reach the same batch. */
function readDisk(songId: string): SongMixAnalysis | null {
  try {
    const file = new File(mixDir(), `${songId}.json`);
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync()) as { savedAt: number; mix: SongMixAnalysis };
    // Stale online: asked again. Offline an old one is better than none.
    if (Date.now() - saved.savedAt > MIX_DISK_TTL_MS && !isOffline()) return null;
    return saved.mix;
  } catch {
    return null;
  }
}

function writeDisk(mix: SongMixAnalysis) {
  try {
    const file = new File(mixDir(), `${mix.songId}.json`);
    void file.write(JSON.stringify({ savedAt: Date.now(), mix })).catch(() => {});
  } catch {
    // Only a cache.
  }
}

// --- Batched requests ---
type Waiter = { resolve: (mix: SongMixAnalysis | null) => void; reject: (e: unknown) => void };
const pending = new Map<string, Waiter[]>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flush() {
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
          if (mix) writeDisk(mix);
          for (const w of list) w.resolve(mix);
        }
      },
      (e) => {
        for (const list of waiters.values()) for (const w of list) w.reject(e);
      },
    );
  }
}

function request(songId: string): Promise<SongMixAnalysis | null> {
  return new Promise((resolve, reject) => {
    const list = pending.get(songId);
    if (list) list.push({ resolve, reject });
    else pending.set(songId, [{ resolve, reject }]);
    // Same tick: the ids asked for together (current + upcoming) share a request.
    flushTimer ??= setTimeout(flush, 0);
  });
}

export function getSongMix(songId: string): Promise<SongMixAnalysis | null> {
  const hit = cache.get(songId);
  if (hit) return hit;
  const saved = readDisk(songId);
  // Offline and not on disk: asked again once online (not kept as "none").
  if (!saved && isOffline()) return Promise.resolve(devMix(songId));
  const load = saved
    ? Promise.resolve(saved)
    : request(songId)
        .then((mix) => mix ?? devMix(songId))
        .catch((e) => {
          // A failed request is tried again next time (not cached as "no analysis").
          cache.delete(songId);
          console.warn('[player] mix analysis request failed', e);
          return devMix(songId);
        });
  cache.set(songId, load);
  return load;
}
