/**
 * Downloaded albums and playlists (web: useOfflineStore). One item downloads
 * at a time, a few files in parallel. Without network (or on cellular with
 * "Wi-Fi only") a download waits in the queue and resumes by itself; files
 * already on disk are not fetched again.
 */
import { create } from 'zustand';
import { fetchSongById } from '@moodify/shared/api/music';
import type { Album, Playlist, Song } from '@moodify/shared/types';
import { http } from '@/lib/api';
import i18n from '@/lib/i18n';
import { kvStorage } from '@/lib/storage';
import { toast } from '@/stores/useToastStore';
import * as db from './db';
import type { ItemType, StoredItem } from './db';
import { useNetworkStore } from './network';
import { blockedBy, planAssets, playlistChanged } from './rules';

const WIFI_ONLY_KEY = 'moodify-download-wifi-only';
const STEMS_KEY = 'moodify-download-instrumentals';
const PARALLEL_FILES = 3;
const FILE_RETRIES = 4;
const RESUME_MS = 10_000;

export interface DownloadJob {
  type: ItemType;
  title: string;
  /** 0..100 */
  progress: number;
  active: boolean;
}

interface OfflineState {
  userId: string | null;
  downloadedItemIds: Set<string>;
  downloadedSongIds: Set<string>;
  /** The stored downloads and their size on disk. */
  items: StoredItem[];
  usedBytes: number;
  jobs: Record<string, DownloadJob>;
  wifiOnly: boolean;
  downloadInstrumentals: boolean;
}

export const useOfflineStore = create<OfflineState>()(() => ({
  userId: null,
  downloadedItemIds: new Set(),
  downloadedSongIds: new Set(),
  items: [],
  usedBytes: 0,
  jobs: {},
  wifiOnly: kvStorage.getItem(WIFI_ONLY_KEY) !== 'false',
  downloadInstrumentals: kvStorage.getItem(STEMS_KEY) !== 'false',
}));

const get = useOfflineStore.getState;
const set = useOfflineStore.setState;

/** The running download, if any. */
let current: { userId: string; id: string; controller: AbortController } | null = null;

export const blockedReason = () => {
  const { isOffline, isExpensive } = useNetworkStore.getState();
  return blockedBy({ offline: isOffline, expensive: isExpensive, wifiOnly: get().wifiOnly });
};

function readDownloaded(userId: string | null) {
  const items = userId ? db.getItems(userId).map((i) => i.item) : [];
  set({
    items,
    usedBytes: userId ? db.usedBytes(userId) : 0,
    downloadedItemIds: new Set(items.map((i) => i._id)),
    downloadedSongIds: new Set(items.flatMap((i) => i.songs.map((song) => song._id))),
  });
}

function setJob(id: string, patch: Partial<DownloadJob> | null) {
  set((s) => {
    const jobs = { ...s.jobs };
    if (!patch) delete jobs[id];
    else if (jobs[id]) jobs[id] = { ...jobs[id], ...patch };
    return { jobs };
  });
}

/** Point the store at the signed-in account (null: signed out). */
export function setOfflineUser(userId: string | null) {
  if (get().userId === userId) return;
  current?.controller.abort();
  current = null;
  const jobs: Record<string, DownloadJob> = {};
  for (const row of userId ? db.getQueue(userId) : []) {
    jobs[row.id] = { type: row.type, title: row.title, progress: 0, active: false };
  }
  set({ userId, jobs });
  readDownloaded(userId);
  void pump();
}

export function setWifiOnly(wifiOnly: boolean) {
  kvStorage.setItem(WIFI_ONLY_KEY, String(wifiOnly));
  set({ wifiOnly });
  onConditionsChanged();
}

export function setDownloadInstrumentals(downloadInstrumentals: boolean) {
  kvStorage.setItem(STEMS_KEY, String(downloadInstrumentals));
  set({ downloadInstrumentals });
}

/** Pause the running download when it may no longer run, or start the next. */
export function onConditionsChanged() {
  if (blockedReason()) current?.controller.abort();
  else void pump();
}

/** Queue a download (or a refresh of an already downloaded item). */
export function downloadItem(id: string, type: ItemType, title: string) {
  const { userId, jobs } = get();
  if (!userId || jobs[id]) return;
  db.addToQueue(userId, { id, type, title });
  set({ jobs: { ...jobs, [id]: { type, title, progress: 0, active: false } } });
  const blocked = blockedReason();
  if (blocked) toast.show(i18n.t(blocked === 'wifi' ? 'mobile.waitingForWifi' : 'mobile.waitingForNetwork'));
  void pump();
}

export function cancelDownload(id: string) {
  const { userId } = get();
  if (!userId) return;
  const running = current?.id === id ? current : null;
  if (running) current = null;
  running?.controller.abort();
  db.removeFromQueue(userId, id);
  db.releaseClaims(userId, id);
  setJob(id, null);
  void pump();
}

export function removeDownload(id: string) {
  const { userId } = get();
  if (!userId) return;
  if (get().jobs[id]) cancelDownload(id);
  db.deleteItem(userId, id);
  readDownloaded(userId);
}

export function clearAllDownloads() {
  const { userId } = get();
  if (!userId) return;
  current?.controller.abort();
  current = null;
  db.deleteAllItems(userId);
  set({ jobs: {} });
  readDownloaded(userId);
}

/** Run `fn` over `items`, `size` at a time; rejects once every worker settled. */
async function pool<T>(items: T[], size: number, fn: (item: T, index: number) => Promise<void>) {
  let next = 0;
  let failure: { error: unknown } | null = null;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (!failure && next < items.length) {
        const i = next++;
        try {
          await fn(items[i], i);
        } catch (error) {
          failure ??= { error };
        }
      }
    }),
  );
  if (failure) throw (failure as { error: unknown }).error;
}

async function retrying(fn: () => Promise<void>, retries: number, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw new Error('aborted');
    try {
      return await fn();
    } catch (error) {
      if (signal.aborted || attempt >= retries) throw error;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
}

async function fetchEntity(type: ItemType, id: string, signal: AbortSignal) {
  const response = await http.get(`/${type}/${id}`, { signal });
  return (type === 'albums' ? response.data.album : response.data) as Album | Playlist;
}

const hasNamedArtists = (song: Song) => Boolean(song.artist?.[0] && song.artist[0].name);

async function run(userId: string, id: string, type: ItemType, signal: AbortSignal) {
  const entity = await fetchEntity(type, id, signal);
  if (!entity?.songs) throw new Error(i18n.t('errors.invalidServerData'));

  // Lists may omit audioUrl: ask for those songs one by one.
  const songs: Song[] = new Array(entity.songs.length);
  await pool(entity.songs, PARALLEL_FILES, async (song, i) => {
    let full = song;
    if (!full.audioUrl) {
      const data = await fetchSongById(song._id);
      full = { ...song, ...data, artist: hasNamedArtists(song) ? song.artist : data.artist };
    }
    if (!full.audioUrl) throw new Error(`Song ${song._id} has no audioUrl`);
    songs[i] = type === 'albums' ? { ...full, albumTitle: full.albumTitle || entity.title } : full;
  });
  if (signal.aborted) throw new Error('aborted');

  const { required, optional } = planAssets(
    entity,
    songs,
    // A stem already on disk stays even with the setting off.
    (url) => get().downloadInstrumentals || db.hasFile(url),
  );
  const assets = [...required, ...optional];
  db.claimFiles(userId, id, assets);

  const done = new Map<string, number>();
  let shown = -1;
  const report = (url: string, fraction: number) => {
    done.set(url, fraction);
    const progress = Math.floor(([...done.values()].reduce((a, b) => a + b, 0) / assets.length) * 100);
    if (progress !== shown && !signal.aborted) {
      shown = progress;
      setJob(id, { progress });
    }
  };

  let failed = 0;
  await pool(assets, PARALLEL_FILES, async (url) => {
    const isRequired = required.includes(url);
    try {
      await retrying(
        () => db.downloadFile(url, signal, (f) => report(url, f)),
        isRequired ? FILE_RETRIES : 1,
        signal,
      );
    } catch (error) {
      if (signal.aborted) throw error;
      if (/space|ENOSPC/i.test(String(error))) {
        throw new Error(i18n.t('offline.storageFull', { itemTitle: entity.title }));
      }
      console.warn(`[offline] failed ${url}`, error);
      if (isRequired) failed++;
    }
    report(url, 1);
  });
  if (signal.aborted) throw new Error('aborted');
  if (failed > 0) {
    throw new Error(i18n.t('offline.filesFailed', { failed, total: required.length }));
  }

  db.saveItem(userId, type, { ...entity, songs, assets } as unknown as StoredItem);
}

async function pump() {
  const { userId, jobs } = get();
  if (current || !userId || blockedReason()) return;
  const [id, job] = Object.entries(jobs)[0] ?? [];
  if (!id) return;
  const mine = { userId, id, controller: new AbortController() };
  current = mine;
  setJob(id, { active: true });
  const refresh = get().downloadedItemIds.has(id);
  let paused = false;
  try {
    await run(userId, id, job.type, mine.controller.signal);
    // Cancelled or signed out in the meantime: whoever did it cleaned up.
    if (current !== mine) return;
    db.removeFromQueue(userId, id);
    setJob(id, null);
    readDownloaded(userId);
    if (!refresh) toast.show(i18n.t('toasts.downloadSuccess', { itemTitle: job.title }));
  } catch (error) {
    if (current !== mine) return;
    const failure = error as { request?: unknown; response?: unknown };
    // Network gone, cellular, or the API did not answer: stays queued.
    paused =
      mine.controller.signal.aborted ||
      Boolean(failure?.request && !failure.response) ||
      blockedReason() !== null;
    if (paused) {
      setJob(id, { active: false, progress: 0 });
    } else {
      console.warn(`[offline] download ${job.type} ${id} failed`, error);
      db.removeFromQueue(userId, id);
      db.releaseClaims(userId, id);
      setJob(id, null);
      const message = error instanceof Error ? error.message : String(error);
      toast.error(i18n.t('toasts.downloadError', { error: message }));
    }
  }
  if (current !== mine) return;
  current = null;
  // Paused: a change of conditions restarts it; the timer covers a silent API.
  if (paused) setTimeout(() => void pump(), RESUME_MS);
  else void pump();
}

/**
 * Takes a song out of the downloaded playlists that `affected` picks. Files stay,
 * so the returned function puts everything back without the network.
 */
export function removeFromDownloads(songId: string, affected: (playlist: Playlist) => boolean): () => void {
  const { userId } = get();
  if (!userId) return () => {};
  const before = db
    .getItems(userId, 'playlists')
    .map(({ item }) => item)
    .filter((item) => affected(item as unknown as Playlist));
  for (const item of before) {
    const songs = (item as unknown as Playlist).songs.filter((s) => s._id !== songId);
    db.saveItem(userId, 'playlists', { ...item, songs } as typeof item);
  }
  return () => before.forEach((item) => db.saveItem(userId, 'playlists', item));
}

/** A downloaded playlist the server has changed since is downloaded again. */
export function refreshIfChanged(playlist: Playlist) {
  const { userId, downloadedItemIds } = get();
  if (!userId || !downloadedItemIds.has(playlist._id) || useNetworkStore.getState().isOffline) return;
  const stored = db.getItem(userId, playlist._id);
  if (stored && playlistChanged(stored, playlist)) {
    downloadItem(playlist._id, 'playlists', stored.title ?? playlist.title);
  }
}

/** On start and after reconnecting (web: syncLibrary). */
export async function syncDownloadedPlaylists() {
  const { userId } = get();
  if (!userId || useNetworkStore.getState().isOffline) return;
  for (const { item } of db.getItems(userId, 'playlists')) {
    try {
      const server = await fetchEntity('playlists', item._id, new AbortController().signal);
      if (get().userId !== userId) return;
      refreshIfChanged(server as Playlist);
    } catch (error) {
      console.warn(`[offline] sync of ${item._id} failed`, error);
    }
  }
}
