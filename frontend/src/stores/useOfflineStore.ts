/* eslint-disable @typescript-eslint/no-explicit-any */
// frontend/src/stores/useOfflineStore.ts
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import {
  saveUserItem,
  deleteUserItem,
  getDb,
  getAllUserAlbums,
  getAllUserPlaylists,
  getAllUserLegacyPlaylistBucket,
  getAllUserSongs,
  getUserItem,
  deleteOfflineDb,
} from "@/lib/offline-db";
import type { Song, Album, Playlist } from "@/types";
import { axiosInstance } from "@/lib/axios";
import toast from "react-hot-toast";
import { useAuthStore } from "./useAuthStore";
import { invalidateArtists } from "@/lib/invalidateQueries";
import { pickM4aUrl } from "@/lib/audioFormat";
import i18n from "@/lib/i18n";
import { getLargeCoverUrl } from "@/lib/imageUrl";
import { getPlaylistDisplayTitle } from "@/lib/entitySection";
import {
  OFFLINE_MEDIA_CACHE,
  LEGACY_HLS_CACHE,
} from "@/lib/offlineCacheNames";
import {
  probeConnectivity,
  onNetworkFailure,
  notifyNetworkFailure,
  msSinceNetworkSuccess,
} from "@/lib/connectivity";
import { isIosDevice, isSafariBrowser } from "@/lib/platform";

type ItemType = "albums" | "playlists";

let offlineNetworkListenersAttached = false;

/** Background connectivity check while online (see init). */
const ONLINE_HEARTBEAT_MS = 30_000;
/** Pause before the confirming probe round. */
const PROBE_CONFIRM_DELAY_MS = 2_000;

/** While "online but unreachable", re-probe until the API answers again. */
let recoveryTimer: ReturnType<typeof setInterval> | null = null;
const startRecoveryPolling = (check: () => Promise<void>) => {
  if (recoveryTimer || !navigator.onLine) return;
  recoveryTimer = setInterval(() => void check(), 10_000);
};
const stopRecoveryPolling = () => {
  if (recoveryTimer) clearInterval(recoveryTimer);
  recoveryTimer = null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One AbortController per in-flight download, so cancel stops the network too. */
const downloadAbortControllers = new Map<string, AbortController>();

class DownloadCancelledError extends Error {
  constructor() {
    super("Download cancelled");
    this.name = "DownloadCancelledError";
  }
}

const isQuotaError = (e: unknown): boolean =>
  e instanceof DOMException &&
  (e.name === "QuotaExceededError" || e.code === 22);

let persistRequested = false;
/** Ask the browser not to evict downloads (Safari/Chrome storage pressure). */
const requestPersistentStorage = async () => {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) {
      return;
    }
    await navigator.storage?.persist?.();
  } catch {
    // not supported — fine
  }
};

const parseM3u8KeyUris = (manifestText: string): string[] => {
  const out: string[] = [];
  // #EXT-X-KEY:METHOD=AES-128,URI="key.key",IV=0x... / #EXT-X-MAP:URI="init.mp4"
  const re = /#EXT-X-(?:KEY|MAP|SESSION-KEY):.*?URI="([^"]+)"/g;
  for (;;) {
    const m = re.exec(manifestText);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
};

const parseM3u8Uris = (manifestText: string): string[] => {
  return manifestText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !l.startsWith("#"));
};

const fetchWithRetry = async (
  url: string,
  opts?: { retries?: number; backoffMs?: number; signal?: AbortSignal },
): Promise<Response> => {
  const retries = opts?.retries ?? 3;
  const backoffMs = opts?.backoffMs ?? 400;
  const signal = opts?.signal;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) throw new DownloadCancelledError();
    try {
      // cache: "no-store" — go to the CDN, not to a possibly stale/opaque
      // HTTP-cache entry. The SW passes cors requests straight through.
      const resp = await fetch(url, {
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      if (resp.type === "opaque") throw new Error("Opaque response");
      return resp;
    } catch (e) {
      if (signal?.aborted) throw new DownloadCancelledError();
      lastErr = e;
      if (attempt === retries) break;
      await sleep(backoffMs * Math.pow(2, attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Failed to fetch");
};

/** All URLs of one HLS stream (manifests, variants, segments, keys, init maps). */
const collectHlsAssetUrls = async (
  hlsUrl: string,
  signal?: AbortSignal,
): Promise<string[]> => {
  const maxDepth = 3;
  const maxManifests = 25;
  const visitedManifests = new Set<string>();
  const assetUrls = new Set<string>();
  const queue: Array<{ url: string; depth: number }> = [
    { url: hlsUrl, depth: 0 },
  ];

  while (queue.length > 0) {
    const { url, depth } = queue.shift()!;
    if (visitedManifests.has(url)) continue;
    visitedManifests.add(url);
    assetUrls.add(url);

    if (visitedManifests.size > maxManifests) {
      throw new Error("Too many HLS manifests (possible loop)");
    }
    if (depth > maxDepth) continue;

    const resp = await fetchWithRetry(url, { retries: 2, signal });
    const text = await resp.text();
    const baseUrl = new URL(url);

    for (const uri of parseM3u8KeyUris(text)) {
      assetUrls.add(new URL(uri, baseUrl).href);
    }
    for (const uri of parseM3u8Uris(text)) {
      const absolute = new URL(uri, baseUrl).href;
      assetUrls.add(absolute);
      if (new URL(absolute).pathname.endsWith(".m3u8")) {
        queue.push({ url: absolute, depth: depth + 1 });
      }
    }
  }

  return Array.from(assetUrls);
};

/** Every size variant of an entity's cover (UI uses srcset, any size may be asked). */
const collectImageUrls = (entity: unknown): string[] => {
  const out = new Set<string>();
  const e = entity as { images?: { url?: string }[] } | null | undefined;
  for (const img of e?.images ?? []) {
    if (img?.url) out.add(img.url);
  }
  const large = getLargeCoverUrl(entity as any);
  if (large) out.add(large);
  return Array.from(out).filter((u) => /^https?:\/\//.test(u));
};

/**
 * Run `fn` over `items` with bounded concurrency. After the first error no new
 * items start, and it rejects only once every running worker has settled, so
 * callers can clean up without a straggler writing to the cache afterwards.
 */
const runPool = async <T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> => {
  let next = 0;
  let firstError: unknown = null;
  let failed = false;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (!failed && next < items.length) {
        const i = next++;
        try {
          await fn(items[i], i);
        } catch (e) {
          if (!failed) {
            failed = true;
            firstError = e;
          }
        }
      }
    },
  );
  await Promise.all(workers);
  if (failed) throw firstError;
};

/**
 * URLs claimed by in-flight downloads (refcount). Cleanup after a cancelled or
 * failed run must not delete files another run is relying on.
 */
const inFlightUrls = new Map<string, number>();
const claimUrls = (urls: string[]) =>
  urls.forEach((u) => inFlightUrls.set(u, (inFlightUrls.get(u) ?? 0) + 1));
const releaseUrls = (urls: string[]) =>
  urls.forEach((u) => {
    const n = (inFlightUrls.get(u) ?? 0) - 1;
    if (n > 0) inFlightUrls.set(u, n);
    else inFlightUrls.delete(u);
  });

type StoredOfflineSong = Song & { offlineAssets?: string[] };
type StoredOfflineItem = {
  _id: string;
  songsData?: StoredOfflineSong[];
  offlineImageUrls?: string[];
};

/** URLs a stored item + its songs occupy in Cache Storage. */
const urlsOfStoredItem = async (
  item: StoredOfflineItem,
): Promise<{ item: Set<string>; bySong: Map<string, Set<string>> }> => {
  const itemUrls = new Set<string>(
    item.offlineImageUrls ?? collectImageUrls(item),
  );
  const bySong = new Map<string, Set<string>>();
  for (const song of item.songsData ?? []) {
    const urls = new Set<string>(collectImageUrls(song));
    if (song.offlineAssets?.length) {
      song.offlineAssets.forEach((u) => urls.add(u));
    } else if (song.hlsUrl) {
      // Legacy download without an asset list: walk the cached manifests.
      urls.add(song.hlsUrl);
      try {
        const queue = [song.hlsUrl];
        const seen = new Set<string>();
        while (queue.length) {
          const m = queue.shift()!;
          if (seen.has(m)) continue;
          seen.add(m);
          const resp =
            (await caches.match(m, { ignoreVary: true })) ?? null;
          if (!resp) continue;
          const text = await resp.text();
          for (const uri of [...parseM3u8Uris(text), ...parseM3u8KeyUris(text)]) {
            const abs = new URL(uri, m).href;
            urls.add(abs);
            if (new URL(abs).pathname.endsWith(".m3u8")) queue.push(abs);
          }
        }
      } catch {
        // best effort
      }
    }
    bySong.set(song._id, urls);
  }
  return { item: itemUrls, bySong };
};

/**
 * Remove files a cancelled/failed download added, except those still needed by
 * a stored download or claimed by a running one.
 */
const removeOrphanedOfflineUrls = async (
  urls: string[],
  userId: string,
): Promise<void> => {
  if (urls.length === 0) return;
  try {
    const [albums, playlists, legacy] = await Promise.all([
      getAllUserAlbums(userId),
      getAllUserPlaylists(userId),
      getAllUserLegacyPlaylistBucket(userId),
    ]);
    const keep = new Set<string>();
    for (const stored of [...albums, ...playlists, ...legacy]) {
      const { item, bySong } = await urlsOfStoredItem(
        stored as unknown as StoredOfflineItem,
      );
      item.forEach((u) => keep.add(u));
      bySong.forEach((set) => set.forEach((u) => keep.add(u)));
    }
    const cache = await caches.open(OFFLINE_MEDIA_CACHE);
    for (const url of urls) {
      if (keep.has(url) || inFlightUrls.has(url)) continue;
      await cache.delete(url, { ignoreVary: true });
    }
  } catch (e) {
    console.warn("[Offline] Cleanup after cancelled download failed", e);
  }
};

const hasPopulatedArtists = (song: Song): boolean => {
  const a: any = (song as any).artist;
  return Array.isArray(a) && a.length > 0 && typeof a[0] === "object" && !!a[0]?.name;
};

interface OfflineState {
  downloadedItemIds: Set<string>;
  downloadedSongIds: Set<string>;
  downloadingItemIds: Set<string>;
  downloadProgress: Map<string, number>;
  isOffline: boolean;
  _hasHydrated: boolean;
  actions: {
    init: () => Promise<void>;
    checkOnlineStatus: () => Promise<void>;
    isDownloaded: (itemId: string) => boolean;
    isSongDownloaded: (songId: string) => boolean;
    isDownloading: (itemId: string) => boolean;
    getDownloadProgress: (itemId: string) => number;
    /** Resolves true when downloaded, false when cancelled/skipped; throws on failure. */
    downloadItem: (itemId: string, itemType: ItemType) => Promise<boolean>;
    cancelDownload: (itemId: string) => void;
    deleteItem: (
      itemId: string,
      itemType: ItemType,
      itemTitle: string
    ) => Promise<void>;
    syncLibrary: () => Promise<void>;
    getStorageUsage: () => Promise<{ usage: number; quota: number }>;
    getDownloadedContentSize: () => Promise<{ usage: number; quota: number }>;
    clearAllDownloads: () => Promise<void>;
    clearAppCache: () => Promise<void>;
    fetchAllDownloaded: () => Promise<(Album | Playlist)[]>;
    updateDownloadedPlaylist: (playlistId: string) => Promise<void>;
  };
}

export const useOfflineStore = create<OfflineState>()(
  persist(
    (set, get) => ({
      downloadedItemIds: new Set(),
      downloadedSongIds: new Set(),
      downloadingItemIds: new Set(),
      downloadProgress: new Map(),
      isOffline: !navigator.onLine,
      _hasHydrated: false,

      actions: {
        init: async () => {
          const userId = useAuthStore.getState().user?.id;
          const isCurrentlyOffline = !navigator.onLine;
          set({ isOffline: isCurrentlyOffline });

          if (!offlineNetworkListenersAttached) {
            offlineNetworkListenersAttached = true;
            const onChange = () => get().actions.checkOnlineStatus();
            window.addEventListener("online", onChange);
            window.addEventListener("offline", onChange);
            // Requests failing with no response while navigator says "online":
            // confirm with a probe and switch to offline mode if unreachable.
            let lastFailureCheckAt = 0;
            onNetworkFailure(() => {
              if (get().isOffline) return;
              // Stall/error signals can burst; one probe per few seconds is enough.
              if (Date.now() - lastFailureCheckAt < 4000) return;
              lastFailureCheckAt = Date.now();
              void get().actions.checkOnlineStatus();
            });
            document.addEventListener("visibilitychange", () => {
              if (document.visibilityState === "visible") onChange();
            });
            // Chrome/Firefox fire "offline" themselves. Safari keeps
            // navigator.onLine === true and fires nothing, so an idle open
            // page would never notice. There (only) re-check, and only when no
            // real request has succeeded recently — active use costs nothing.
            if (isIosDevice() || isSafariBrowser()) {
              setInterval(() => {
                if (
                  !get().isOffline &&
                  navigator.onLine &&
                  document.visibilityState === "visible" &&
                  msSinceNetworkSuccess() >= ONLINE_HEARTBEAT_MS
                ) {
                  void get().actions.checkOnlineStatus();
                }
              }, ONLINE_HEARTBEAT_MS);
            }
            // The SW reports media fetches that failed at the network level.
            navigator.serviceWorker?.addEventListener("message", (event) => {
              if (event.data?.type === "moodify-network-failure") {
                notifyNetworkFailure();
              }
            });
          }
          if (!isCurrentlyOffline) {
            void get().actions.checkOnlineStatus();
          }

          if (!userId) {
            set({ downloadedItemIds: new Set(), downloadedSongIds: new Set() });
            return;
          }

          const [albums, playlists, legacyPlaylistRows, songs] =
            await Promise.all([
              getAllUserAlbums(userId),
              getAllUserPlaylists(userId),
              getAllUserLegacyPlaylistBucket(userId),
              getAllUserSongs(userId),
            ]);

          const allItemKeys = [
            ...albums.map((i) => i._id),
            ...playlists.map((i) => i._id),
            ...legacyPlaylistRows.map((i) => i._id),
          ];
          const allSongKeys = songs.map((s) => s._id);

          set({
            downloadedItemIds: new Set(allItemKeys),
            downloadedSongIds: new Set(allSongKeys),
          });

          if (isCurrentlyOffline) {
            console.log("[Offline Startup] Forcing data fetch from IndexedDB.");
            void invalidateArtists();
          }
        },

        checkOnlineStatus: async () => {
          if (!navigator.onLine) {
            stopRecoveryPolling();
            if (!get().isOffline) set({ isOffline: true });
            return;
          }
          let reachable = await probeConnectivity();
          if (!reachable && !get().isOffline && navigator.onLine) {
            // One slow/failed probe is not enough to flip the whole app
            // offline (redirects, refetches): confirm with a second round.
            await sleep(PROBE_CONFIRM_DELAY_MS);
            reachable = await probeConnectivity();
          }
          if (get().isOffline === !reachable) {
            if (!reachable) startRecoveryPolling(get().actions.checkOnlineStatus);
            return;
          }
          set({ isOffline: !reachable });
          if (reachable) stopRecoveryPolling();
          else startRecoveryPolling(get().actions.checkOnlineStatus);
        },

        isDownloaded: (itemId) => get().downloadedItemIds.has(itemId),
        isSongDownloaded: (songId) => get().downloadedSongIds.has(songId),
        isDownloading: (itemId) => get().downloadingItemIds.has(itemId),
        getDownloadProgress: (itemId) =>
          get().downloadProgress.get(itemId) || 0,
        cancelDownload: (itemId) => {
          downloadAbortControllers.get(itemId)?.abort();
          // Detach: the cancelled run may still be settling; only the current
          // run (if the user retries) may touch this item's state.
          downloadAbortControllers.delete(itemId);
          set((state) => {
            const newDownloading = new Set(state.downloadingItemIds);
            newDownloading.delete(itemId);
            const newProgress = new Map(state.downloadProgress);
            newProgress.delete(itemId);
            return {
              downloadingItemIds: newDownloading,
              downloadProgress: newProgress,
            };
          });
        },

        syncLibrary: async () => {
          const { isOffline } = get();
          const userId = useAuthStore.getState().user?.id;
          if (isOffline || !userId) return;

          toast.loading(i18n.t("toasts.syncingLibrary"), { id: "sync-toast" });

          try {
            const [localPlaylists, legacyPlaylistRows] = await Promise.all([
              getAllUserPlaylists(userId),
              getAllUserLegacyPlaylistBucket(userId),
            ]);

            for (const localPlaylist of localPlaylists) {
              try {
                const serverResponse = await axiosInstance.get(
                  `/playlists/${localPlaylist._id}`,
                );
                const serverPlaylist = serverResponse.data;
                const serverDate = serverPlaylist.updatedAt;
                const localDate = localPlaylist.updatedAt;

                if (new Date(serverDate) > new Date(localDate)) {
                  toast.loading(
                    i18n.t("toasts.updatingItem", {
                      itemTitle: getPlaylistDisplayTitle(
                        localPlaylist,
                        i18n.language,
                        i18n.t,
                      ),
                    }),
                    {
                      id: `sync-${localPlaylist._id}`,
                    },
                  );
                  await get().actions.downloadItem(
                    localPlaylist._id,
                    "playlists",
                  );
                  toast.dismiss(`sync-${localPlaylist._id}`);
                }
              } catch (e) {
                console.error(
                  `Failed to sync playlist ${localPlaylist._id}`,
                  e,
                );
              }
            }

            for (const row of legacyPlaylistRows) {
              try {
                const serverResponse = await axiosInstance.get(
                  `/playlists/${row._id}`,
                );
                const serverPl = serverResponse.data;
                const localUpdated = new Date(
                  row.updatedAt || row.lastGeneratedAt || 0,
                );
                if (new Date(serverPl.updatedAt) > localUpdated) {
                  toast.loading(
                    i18n.t("toasts.updatingItem", {
                      itemTitle: getPlaylistDisplayTitle(
                        row,
                        i18n.language,
                        i18n.t,
                      ),
                    }),
                    {
                      id: `sync-${row._id}`,
                    },
                  );
                  await get().actions.downloadItem(row._id, "playlists");
                  toast.dismiss(`sync-${row._id}`);
                }
              } catch (e) {
                console.error(`Failed to sync offline playlist ${row._id}`, e);
              }
            }

            toast.success(i18n.t("toasts.syncSuccess"), { id: "sync-toast" });
          } catch (error) {
            console.error("Library sync failed:", error);
            toast.error(i18n.t("toasts.syncError"), { id: "sync-toast" });
          }
        },

        fetchAllDownloaded: async () => {
          const userId = useAuthStore.getState().user?.id;
          if (!userId) return [];
          const [albums, playlists, legacyRows] = await Promise.all([
            getAllUserAlbums(userId),
            getAllUserPlaylists(userId),
            getAllUserLegacyPlaylistBucket(userId),
          ]);
          return [...albums, ...playlists, ...legacyRows];
        },

        updateDownloadedPlaylist: async (playlistId: string) => {
          const userId = useAuthStore.getState().user?.id;
          if (!userId) return;

          const { isDownloaded } = get().actions;
          if (!isDownloaded(playlistId)) return;

          try {
            console.log(
              `[Offline] Updating downloaded playlist ${playlistId}`,
            );

            const response = await axiosInstance.get(
              `/playlists/${playlistId}`,
            );
            const updatedData = response.data;

            if (!updatedData || !updatedData.songs) {
              throw new Error(i18n.t("errors.invalidServerData"));
            }

            const itemToUpdate = {
              ...updatedData,
              songsData: updatedData.songs,
              userId,
            };

            await saveUserItem("playlists", itemToUpdate);

            console.log(
              `[Offline] Playlist ${playlistId} updated successfully`,
            );
            toast.success(i18n.t("toasts.personalMixUpdated"));
          } catch (error) {
            console.error(
              `[Offline] Failed to update playlist ${playlistId}:`,
              error,
            );
            toast.error(i18n.t("toasts.updateError"));
          }
        },

        downloadItem: async (itemId, itemType) => {
          const userId = useAuthStore.getState().user?.id;
          if (!userId) {
            toast.error(i18n.t("toasts.loginRequiredForDownload"));
            return false;
          }
          if (get().isOffline) {
            throw new Error(i18n.t("offline.needsNetwork"));
          }
          if (get().downloadingItemIds.has(itemId)) return false;

          const controller = new AbortController();
          downloadAbortControllers.set(itemId, controller);
          const { signal } = controller;
          const checkCancelled = () => {
            if (signal.aborted) throw new DownloadCancelledError();
          };
          const setProgress = (pct: number) =>
            set((state) => {
              if (downloadAbortControllers.get(itemId) !== controller) return {};
              if (!state.downloadingItemIds.has(itemId)) return {};
              return {
                downloadProgress: new Map(state.downloadProgress).set(
                  itemId,
                  pct,
                ),
              };
            });

          set((state) => ({
            downloadingItemIds: new Set(state.downloadingItemIds).add(itemId),
            downloadProgress: new Map(state.downloadProgress).set(itemId, 0),
          }));

          void requestPersistentStorage();
          if (!navigator.serviceWorker?.controller) {
            // Files still land in Cache Storage, but without a SW nothing
            // serves them offline (e.g. `npm run dev`: SW is disabled there).
            console.warn(
              "[Offline] No active service worker: downloads won't play offline. Test with `npm run preview:pwa`.",
            );
          }
          let itemTitle = itemId;
          const isCurrentRun = () =>
            downloadAbortControllers.get(itemId) === controller;
          /** Files this run put into the cache (removed again on cancel/failure). */
          const addedUrls: string[] = [];
          let claimed: string[] = [];
          let succeeded = false;

          try {
            const endpoint =
              itemType === "albums"
                ? `/albums/${itemId}`
                : `/playlists/${itemId}`;
            const storeName: "albums" | "playlists" =
              itemType === "albums" ? "albums" : "playlists";

            const response = await axiosInstance.get(endpoint, { signal });
            const serverItemData =
              itemType === "albums" ? response.data.album : response.data;

            if (!serverItemData || !serverItemData.songs) {
              throw new Error(i18n.t("errors.invalidServerData"));
            }
            itemTitle = serverItemData.title || itemId;
            checkCancelled();
            setProgress(5);

            // 1. Resolve full songs (lists often omit hlsUrl) + their HLS asset lists.
            const sourceSongs = serverItemData.songs as Song[];
            const resolvedSongs: StoredOfflineSong[] = new Array(
              sourceSongs.length,
            );
            let resolvedCount = 0;
            await runPool(sourceSongs, 4, async (song, i) => {
              checkCancelled();
              let fullSong: Song = song;
              if (!fullSong.hlsUrl) {
                const fullResp = await axiosInstance.get(`/songs/${song._id}`, {
                  signal,
                });
                // Don't overwrite populated artists with raw ids
                fullSong = {
                  ...song,
                  ...fullResp.data,
                  artist: hasPopulatedArtists(song)
                    ? (song as any).artist
                    : fullResp.data.artist,
                };
              }
              if (!fullSong.hlsUrl) {
                throw new Error(`Song ${song._id} has no hlsUrl`);
              }
              // Spike: one .m4a per track instead of manifest + segments.
              const m4aUrl = pickM4aUrl(fullSong, false);
              const offlineAssets = m4aUrl
                ? [m4aUrl]
                : await collectHlsAssetUrls(fullSong.hlsUrl, signal);
              resolvedSongs[i] = { ...fullSong, offlineAssets };
              resolvedCount++;
              setProgress(5 + Math.round((resolvedCount / sourceSongs.length) * 20));
            });
            checkCancelled();

            // 2. Assets: audio must be complete; covers are best effort.
            const offlineImageUrls = collectImageUrls(serverItemData);
            const requiredUrls = new Set<string>();
            const optionalUrls = new Set<string>(offlineImageUrls);
            for (const song of resolvedSongs) {
              song.offlineAssets!.forEach((u) => requiredUrls.add(u));
              collectImageUrls(song).forEach((u) => optionalUrls.add(u));
            }
            requiredUrls.forEach((u) => optionalUrls.delete(u));

            const cache = await caches.open(OFFLINE_MEDIA_CACHE);
            const allUrls = [
              ...Array.from(requiredUrls).map((url) => ({ url, required: true })),
              ...Array.from(optionalUrls).map((url) => ({ url, required: false })),
            ];
            const failedRequired: string[] = [];
            let done = 0;
            claimed = allUrls.map((a) => a.url);
            claimUrls(claimed);

            await runPool(allUrls, 6, async ({ url, required }) => {
              checkCancelled();
              try {
                // Already downloaded (shared song / resumed download)?
                const existing = await cache.match(url, { ignoreVary: true });
                if (!existing) {
                  const resp = await fetchWithRetry(url, {
                    retries: required ? 4 : 1,
                    signal,
                  });
                  await cache.put(url, resp);
                  addedUrls.push(url);
                }
              } catch (error) {
                if (error instanceof DownloadCancelledError) throw error;
                if (isQuotaError(error)) throw error;
                if (required) failedRequired.push(url);
                console.warn(`[Offline] Failed to cache ${url}:`, error);
              } finally {
                done++;
                setProgress(25 + Math.round((done / allUrls.length) * 70));
              }
            });
            checkCancelled();

            if (requiredUrls.size === 0 || failedRequired.length > 0) {
              throw new Error(
                i18n.t("offline.filesFailed", {
                  failed: failedRequired.length,
                  total: requiredUrls.size,
                }),
              );
            }

            // 3. Metadata to IndexedDB (only after every audio file is cached).
            const itemToSave = {
              ...serverItemData,
              songsData: resolvedSongs,
              songs: resolvedSongs,
              offlineImageUrls,
              userId,
            };
            await saveUserItem(storeName, itemToSave as any);
            for (const song of resolvedSongs) {
              await saveUserItem("songs", { ...song, userId });
            }

            succeeded = true;
            set((state) => ({
              downloadedItemIds: new Set(state.downloadedItemIds).add(itemId),
              downloadedSongIds: new Set([
                ...state.downloadedSongIds,
                ...resolvedSongs.map((s) => s._id),
              ]),
            }));
            return true;
          } catch (error) {
            const cancelled =
              error instanceof DownloadCancelledError ||
              signal.aborted ||
              (error as any)?.name === "CanceledError";
            if (cancelled) return false;
            // Stop the other pool workers still fetching for this item.
            controller.abort();
            console.error(`Failed to download ${itemType} ${itemId}:`, error);
            if (isQuotaError(error)) {
              throw new Error(i18n.t("offline.storageFull", { itemTitle }));
            }
            throw error;
          } finally {
            releaseUrls(claimed);
            if (!succeeded && addedUrls.length > 0) {
              void removeOrphanedOfflineUrls(addedUrls, userId);
            }
            // A cancelled run that is still settling must not reset the state
            // of a newer run of the same item (cancel → retry).
            if (isCurrentRun()) {
              downloadAbortControllers.delete(itemId);
              set((state) => {
                if (!state.downloadingItemIds.has(itemId)) return {};
                const newDownloading = new Set(state.downloadingItemIds);
                newDownloading.delete(itemId);
                const newProgress = new Map(state.downloadProgress);
                newProgress.delete(itemId);
                return {
                  downloadingItemIds: newDownloading,
                  downloadProgress: newProgress,
                };
              });
            }
          }
        },

        deleteItem: async (itemId, itemType, itemTitle) => {
          const userId = useAuthStore.getState().user?.id;
          if (!userId) return;

          try {
            let storeName: "albums" | "playlists" | "mixes" =
              itemType === "albums" ? "albums" : "playlists";

            let itemToDelete = await getUserItem(storeName, itemId, userId);
            if (!itemToDelete && itemType === "playlists") {
              itemToDelete = await getUserItem("mixes", itemId, userId);
              if (itemToDelete) storeName = "mixes";
            }
            if (!itemToDelete) {
              // Stale id (e.g. IndexedDB evicted): just drop it from state.
              set((state) => {
                const next = new Set(state.downloadedItemIds);
                next.delete(itemId);
                return { downloadedItemIds: next };
              });
              return;
            }

            const songs: StoredOfflineSong[] =
              (itemToDelete as any).songsData || [];

            // URLs still needed by the other downloaded items stay cached.
            const [allAlbums, allPlaylists, legacyRows] = await Promise.all([
              getAllUserAlbums(userId),
              getAllUserPlaylists(userId),
              getAllUserLegacyPlaylistBucket(userId),
            ]);
            const others = [...allAlbums, ...allPlaylists, ...legacyRows].filter(
              (item) => item._id !== itemId,
            ) as unknown as StoredOfflineItem[];

            const keepUrls = new Set<string>();
            const keepSongIds = new Set<string>();
            for (const other of others) {
              const { item, bySong } = await urlsOfStoredItem(other);
              item.forEach((u) => keepUrls.add(u));
              bySong.forEach((urls, songId) => {
                keepSongIds.add(songId);
                urls.forEach((u) => keepUrls.add(u));
              });
            }

            const { item: itemUrls, bySong } = await urlsOfStoredItem(
              itemToDelete as unknown as StoredOfflineItem,
            );
            const urlsToDelete = new Set<string>(itemUrls);
            bySong.forEach((urls) => urls.forEach((u) => urlsToDelete.add(u)));
            keepUrls.forEach((u) => urlsToDelete.delete(u));

            for (const cacheName of [OFFLINE_MEDIA_CACHE, LEGACY_HLS_CACHE]) {
              if (!(await caches.has(cacheName))) continue;
              const cache = await caches.open(cacheName);
              for (const url of urlsToDelete) {
                await cache.delete(url, { ignoreVary: true });
              }
            }

            await deleteUserItem(storeName, itemId);
            const removedSongIds: string[] = [];
            for (const song of songs) {
              if (!keepSongIds.has(song._id)) {
                await deleteUserItem("songs", song._id);
                removedSongIds.push(song._id);
              }
            }

            set((state) => {
              const newDownloaded = new Set(state.downloadedItemIds);
              newDownloaded.delete(itemId);
              const newDownloadedSongs = new Set(state.downloadedSongIds);
              removedSongIds.forEach((id) => newDownloadedSongs.delete(id));
              return {
                downloadedItemIds: newDownloaded,
                downloadedSongIds: newDownloadedSongs,
              };
            });

            toast.success(
              i18n.t("toasts.itemRemovedFromDownloads", { itemTitle })
            );
          } catch (error) {
            console.error(`Failed to delete ${itemType} ${itemId}:`, error);
            toast.error(i18n.t("toasts.removeItemError", { itemTitle }));
          }
        },
        getStorageUsage: async () => {
          if (navigator.storage && navigator.storage.estimate) {
            const estimation = await navigator.storage.estimate();
            return {
              usage: estimation.usage || 0,
              quota: estimation.quota || 0,
            };
          }
          return { usage: 0, quota: 0 };
        },
        getDownloadedContentSize: async () => {
          const userId = useAuthStore.getState().user?.id;
          if (!userId) return { usage: 0, quota: 0 };

          try {
            // Реальный размер берём из Cache Storage, чтобы не было двойного счёта
            let totalSize = 0;
            const cacheNames = await caches.keys();
            for (const cacheName of cacheNames) {
              // считаем только то, что относится к оффлайн/медиа (и workbox runtime)
              if (
                !cacheName.startsWith("moodify-") &&
                !cacheName.startsWith("workbox-")
              )
                continue;
              const cache = await caches.open(cacheName);
              const keys = await cache.keys();
              for (const req of keys) {
                const resp = await cache.match(req);
                if (!resp) continue;
                try {
                  const blob = await resp.blob();
                  totalSize += blob.size;
                } catch {
                  // ignore
                }
              }
            }

            // Get total quota
            const quota = navigator.storage?.estimate
              ? (await navigator.storage.estimate()).quota || 0
              : 0;

            return { usage: totalSize, quota };
          } catch (error) {
            console.error(
              "Failed to calculate downloaded content size:",
              error
            );
            return { usage: 0, quota: 0 };
          }
        },
        clearAllDownloads: async () => {
          const userId = useAuthStore.getState().user?.id;
          if (!userId) {
            toast.error(i18n.t("toasts.loginToClearDownloads"));
            return;
          }

          if (get().downloadedItemIds.size === 0) {
            toast.success(i18n.t("toasts.noDownloadsToClear"));
            return;
          }

          toast.loading(i18n.t("toasts.clearingDownloads"));
          try {
            const db = await getDb();
            await Promise.all([
              db.clear("albums"),
              db.clear("playlists"),
              db.clear("mixes"),
              db.clear("songs"),
            ]);

            await Promise.all([
              caches.delete(OFFLINE_MEDIA_CACHE),
              caches.delete(LEGACY_HLS_CACHE),
            ]);

            downloadAbortControllers.forEach((c) => c.abort());
            set({
              downloadedItemIds: new Set(),
              downloadingItemIds: new Set(),
              downloadedSongIds: new Set(),
              downloadProgress: new Map(),
            });

            toast.dismiss();
            toast.success(i18n.t("toasts.downloadsCleared"));
          } catch (error) {
            console.error("Failed to clear all downloads:", error);
            toast.dismiss();
            toast.error(i18n.t("toasts.clearDownloadsError"));
          }
        },

        clearAppCache: async () => {
          try {
            // 1) stop service workers (so they don't re-populate caches mid-clear)
            if ("serviceWorker" in navigator) {
              const regs = await navigator.serviceWorker.getRegistrations();
              await Promise.allSettled(regs.map((r) => r.unregister()));
            }

            // 2) delete all Cache Storage entries
            if ("caches" in window) {
              const names = await caches.keys();
              await Promise.allSettled(names.map((n) => caches.delete(n)));
            }

            // 3) delete offline IndexedDB
            await deleteOfflineDb().catch(() => {});

            // 4) clear persisted localStorage keys (new + legacy)
            const keysToRemove: string[] = [];
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (!k) continue;
              if (
                k.startsWith("moodify-") ||
                k.startsWith("moodify-studio-") ||
                k === "moodify-offline-storage"
              ) {
                keysToRemove.push(k);
              }
            }
            keysToRemove.forEach((k) => localStorage.removeItem(k));

            // 5) reset in-memory offline state
            set({
              downloadedItemIds: new Set(),
              downloadedSongIds: new Set(),
              downloadingItemIds: new Set(),
              downloadProgress: new Map(),
            });

            toast.success(i18n.t("toasts.cacheCleared", "Кэш приложения очищен"));

            // 6) reload so newest SW/assets apply without hard reload
            window.location.reload();
          } catch (e) {
            console.error("[Offline] Failed to clear app cache", e);
            toast.error(
              i18n.t("toasts.cacheClearFailed", "Не удалось очистить кэш"),
            );
          }
        },
      },
    }),
    {
      name: "moodify-offline-storage",
      storage: createJSONStorage(() => localStorage, {
        replacer: (_, value: any) => {
          if (value instanceof Set) {
            return { __type: "Set", value: Array.from(value) };
          }
          return value;
        },
        reviver: (_, value: any) => {
          if (value && value.__type === "Set") {
            return new Set(value.value);
          }
          return value;
        },
      }),
      partialize: (state) => ({
        downloadedItemIds: state.downloadedItemIds,
        downloadedSongIds: state.downloadedSongIds,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state._hasHydrated = true;
        }
      },
    }
  )
);
