import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import toast from "react-hot-toast";
import { useOfflineStore } from "./useOfflineStore";
import { silentAudioService } from "@/lib/silentAudioService";
import { unlockAudioElement } from "@/lib/audioBridge";
import { isDesktopApp } from "@/lib/desktopApp";
import { useAudioSettingsStore } from "@/lib/webAudio";
import {
  fetchSongById,
  fetchAlbumTitle,
  fetchAutoplayTracks,
  requestSongInstrumental,
  fetchSongInstrumental,
} from "@moodify/shared/api/music";
import i18n from "@/lib/i18n";
import { fetchPlaylistSmartShuffle } from "@moodify/shared/api/playlists";
import { getUserItem } from "@/lib/offline-db";
import { useAuthStore } from "./useAuthStore";
import {
  createPlayerSlice,
  partializePlayerState,
  type PlayerStore,
} from "@moodify/shared/player/playerStore";

// Queue, shuffle, repeat, autoplay and instrumental logic live in
// @moodify/shared/player/playerStore (shared with mobile). This file wires the
// web platform in: toasts, offline downloads (IndexedDB), the iOS silent-audio
// keepalive, the <audio> gesture unlock and localStorage persistence.

const migrateLocalStorageKey = (fromKey: string, toKey: string) => {
  try {
    if (typeof window === "undefined") return;
    const existingNew = localStorage.getItem(toKey);
    if (existingNew) return;
    const old = localStorage.getItem(fromKey);
    if (!old) return;
    localStorage.setItem(toKey, old);
    localStorage.removeItem(fromKey);
  } catch {
    // ignore
  }
};

migrateLocalStorageKey(
  "moodify-studio-player-storage",
  "moodify-player-storage",
);

const isMobileDevice = () => {
  if (typeof window === "undefined") return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent,
  );
};

export const usePlayerStore = create<PlayerStore>()(
  persist(
    createPlayerSlice({
      api: {
        fetchSongById,
        fetchAlbumTitle,
        fetchAutoplayTracks,
        requestSongInstrumental,
        fetchSongInstrumental,
        fetchPlaylistSmartShuffle,
      },
      notify: (message) => toast(message),
      notifyError: (message) => toast.error(message),
      t: (key) => i18n.t(key),
      isOffline: () => useOfflineStore.getState().isOffline,
      isSongDownloaded: (songId) =>
        useOfflineStore.getState().actions.isSongDownloaded(songId),
      getOfflineSong: async (songId) => {
        const userId = useAuthStore.getState().user?.id;
        if (!userId) return null;
        return (await getUserItem("songs", songId, userId)) ?? null;
      },
      isInstrumentalDownloaded: (song) =>
        Boolean(
          song.instrumentalAudioUrl &&
            useOfflineStore
              .getState()
              .downloadedStemUrls.has(song.instrumentalAudioUrl),
        ),
      unlockAudio: unlockAudioElement,
      onPlaybackIntent: (playing) => {
        if (playing) silentAudioService.play();
        else silentAudioService.pause();
      },
      defaultMasterVolume: isMobileDevice() ? 100 : 75,
      // The desktop app's controller plays a skip when its URL is here (as on mobile).
      switchBeforeData: isDesktopApp,
      wantsMixOrder: () =>
        isDesktopApp && useAudioSettingsStore.getState().automixEnabled,
    }),
    {
      name: "moodify-player-storage",
      storage: createJSONStorage(() => localStorage),
      partialize: partializePlayerState,
      onRehydrateStorage: () => {
        return (persistedState, error) => {
          if (error) console.log("an error happened during rehydration", error);
          if (persistedState) {
            persistedState.isPlaying = false;
            persistedState.isFullScreenPlayerOpen = false;
            persistedState.currentTime = 0;
            if (isMobileDevice()) persistedState.masterVolume = 100;
          }
          queueMicrotask(() => {
            void usePlayerStore.getState().hydrateCurrentSong();
          });
        };
      },
    },
  ),
);
