/**
 * AutoMix analysis per song (@moodify/shared/player/mixCache), kept on disk
 * (the cache dir, `mix/<id>.json`): an analysis doesn't change, so a song heard
 * before needs no request, offline too. Kept MIX_DISK_TTL_MS, then asked again
 * (a re-analysis replaces it). The OS may clear the dir.
 *
 * Dev: songs not analysed in the database yet can be given an analysis from
 * the local analyzer with `node mobile/scripts/dev-mix.mjs <songId>…`, which
 * writes it to the simulator app's Documents/devmix/<id>.json; used only in
 * __DEV__ and only when the API has none.
 */
import { Directory, File, Paths } from 'expo-file-system';
import type { SongMixAnalysis } from '@moodify/shared/api/music';
import { createMixCache } from '@moodify/shared/player/mixCache';
import { isOffline } from '@/offline/network';

const MIX_DISK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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

export const getSongMix = createMixCache({
  isOffline,
  read: readDisk,
  write: writeDisk,
  fallback: devMix,
});
