/**
 * AutoMix analysis per song (GET /api/songs/:id/mix), fetched once per app
 * run and kept in memory: a plan needs the current and the next song's.
 * Offline there is no request (AutoMix then falls back to the crossfade).
 *
 * Dev: songs not analysed in the database yet can be given an analysis from
 * the local analyzer with `node mobile/scripts/dev-mix.mjs <songId>…`, which
 * writes it to the simulator app's Documents/devmix/<id>.json; used only in
 * __DEV__ and only when the API has none.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { fetchSongMix, type SongMixAnalysis } from '@moodify/shared/api/music';
import { isOffline } from '@/offline/network';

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

export function getSongMix(songId: string): Promise<SongMixAnalysis | null> {
  const hit = cache.get(songId);
  if (hit) return hit;
  if (isOffline()) return Promise.resolve(devMix(songId));
  const request = fetchSongMix(songId)
    .then((mix) => mix ?? devMix(songId))
    .catch((e) => {
      // A failed request is tried again next time (not cached as "no analysis").
      cache.delete(songId);
      console.warn('[player] mix analysis request failed', e);
      return devMix(songId);
    });
  cache.set(songId, request);
  return request;
}
