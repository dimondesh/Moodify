import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  fetchAlbumTitle,
  fetchAutoplayTracks,
  fetchSongById,
  fetchSongInstrumental,
  requestSongInstrumental,
} from '@moodify/shared/api/music';
import { fetchPlaylistSmartShuffle } from '@moodify/shared/api/playlists';
import {
  createPlayerSlice,
  partializePlayerState,
  type PlayerStore,
} from '@moodify/shared/player/playerStore';
import i18n from '@/lib/i18n';
import { kvStorage } from '@/lib/storage';
import { localPath } from '@/offline/db';
import { isOffline } from '@/offline/network';
import { downloadedSongs } from '@/offline/source';
import { useOfflineStore } from '@/offline/useOfflineStore';
import { toast } from '@/stores/useToastStore';
import { skipUnchangedPersist } from './skipUnchangedPersist';
import { useAudioSettingsStore } from './useAudioSettingsStore';

/**
 * The web player's queue / shuffle / repeat / autoplay / instrumental logic
 * (@moodify/shared/player/playerStore) with the mobile platform wired in.
 * Audio is driven from this state by src/player/controller.ts.
 */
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
      notify: (message) => toast.show(message),
      notifyError: (message) => toast.error(message),
      t: (key) => i18n.t(key),
      isOffline,
      isSongDownloaded: (songId) => useOfflineStore.getState().downloadedSongIds.has(songId),
      getOfflineSong: async (songId) => {
        const userId = useOfflineStore.getState().userId;
        return userId ? (downloadedSongs(userId).find((s) => s._id === songId) ?? null) : null;
      },
      isInstrumentalDownloaded: (song) =>
        Boolean(song.instrumentalAudioUrl && localPath(song.instrumentalAudioUrl)),
      // Native audio needs no gesture unlock and no silent keepalive.
      unlockAudio: () => {},
      onPlaybackIntent: () => {},
      // The hardware buttons set the volume, like the web on phones.
      defaultMasterVolume: 100,
      // A skip shows the next track at once; the controller plays it when its URL is here.
      switchBeforeData: true,
      wantsMixOrder: () => useAudioSettingsStore.getState().automixEnabled,
    }),
    {
      name: 'moodify-player-storage',
      ...skipUnchangedPersist(partializePlayerState, createJSONStorage(() => kvStorage)!),
      onRehydrateStorage: () => (persistedState, error) => {
        if (error) console.warn('[player] rehydrate failed', error);
        if (persistedState) {
          persistedState.isPlaying = false;
          persistedState.isFullScreenPlayerOpen = false;
          persistedState.currentTime = 0;
          persistedState.masterVolume = 100;
        }
        queueMicrotask(() => {
          void usePlayerStore.getState().hydrateCurrentSong();
        });
      },
    },
  ),
);

/** The last track change was a pick (list, queue, play button), not a skip. */
export let pickedByHand = false;

const { playAlbum, setCurrentSong, playNext, playPrevious } = usePlayerStore.getState();
usePlayerStore.setState({
  playAlbum: (...args) => {
    pickedByHand = true;
    return playAlbum(...args);
  },
  setCurrentSong: (song) => {
    pickedByHand = true;
    return setCurrentSong(song);
  },
  playNext: () => {
    pickedByHand = false;
    return playNext();
  },
  playPrevious: () => {
    pickedByHand = false;
    return playPrevious();
  },
});
