/**
 * The shared player controller (@moodify/shared/player/playerController)
 * wired to the desktop app, in place of layout/AudioPlayer.tsx.
 */
import toast from "react-hot-toast";
import { createMixCache } from "@moodify/shared/player/mixCache";
import { startPlayerController } from "@moodify/shared/player/playerController";
import { axiosInstance } from "@/lib/axios";
import i18n from "@/lib/i18n";
import { invalidateListenHistory } from "@/lib/invalidateQueries";
import { OFFLINE_MEDIA_CACHE } from "@/lib/offlineCacheNames";
import { resolvePlaybackRate, useAudioSettingsStore } from "@/lib/webAudio";
import { useAuthStore } from "@/stores/useAuthStore";
import { jam, takeResumePosition, useConnectStore } from "@/stores/useConnectStore";
import { useJamStore } from "@/stores/useJamStore";
import { useOfflineStore } from "@/stores/useOfflineStore";
import { usePlayerStore } from "@/stores/usePlayerStore";
import { OFFLINE_PREFIX } from "./deckMessages";
import { createDesktopEngine, type DesktopEngine } from "./desktopEngine";
import { hideNowPlaying, showNowPlaying } from "./nowPlaying";

const isOffline = () => useOfflineStore.getState().isOffline;

const getSongMix = createMixCache({ isOffline });

/** URLs in the downloads cache. */
let downloaded = new Set<string>();

async function readDownloaded() {
  try {
    const cache = await caches.open(OFFLINE_MEDIA_CACHE);
    downloaded = new Set((await cache.keys()).map((request) => request.url));
  } catch (e) {
    console.warn("[player] downloads can't be read", e);
  }
}

async function start(engine: DesktopEngine) {
  await readDownloaded();
  useOfflineStore.subscribe((s, prev) => {
    if (
      s.downloadedSongIds !== prev.downloadedSongIds ||
      s.downloadedStemUrls !== prev.downloadedStemUrls
    ) {
      void readDownloaded();
    }
  });

  startPlayerController({
    engine,
    playerStore: usePlayerStore,
    connectStore: useConnectStore,
    settingsStore: useAudioSettingsStore,
    selectPlaybackRate: (s) =>
      resolvePlaybackRate(s.playbackRateEnabled, s.playbackRatePreset, s.playbackRate),
    getSongMix,
    isOffline,
    localPath: (url) => (downloaded.has(url) ? OFFLINE_PREFIX + url : null),
    forgetFile: (url) => downloaded.delete(url),
    getUser: () => useAuthStore.getState().user,
    postListen: (songId, body) =>
      axiosInstance
        .post(`/songs/${songId}/listen`, body)
        .then(() => invalidateListenHistory()),
    t: (key) => i18n.t(key),
    toastError: (message) => toast.error(message),
    setWaiting: () => {},
    showNowPlaying,
    hideNowPlaying,
    takeResume: takeResumePosition,
    jam: { store: useJamStore, holdEnd: jam.holdEnd, setProbe: jam.setProbe },
    dev: import.meta.env.DEV,
  });
  // For the console.
  if (import.meta.env.DEV) Object.assign(window, { __moodifyEngine: engine });
}

let started = false;

/** Once, for the app's lifetime (the layout unmounts on the sign-in pages). */
export function startDesktopPlayer() {
  if (started) return;
  started = true;
  createDesktopEngine()
    .then(start)
    .catch((e: unknown) => console.error("[player] the engine didn't start", e));
}
