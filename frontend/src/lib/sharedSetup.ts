/**
 * Wires @moodify/shared to the web app: API client, downloads (IndexedDB),
 * toasts and storage. Imported first in main.tsx, before anything can call the API.
 */
import toast from "react-hot-toast";
import { configureApi } from "@moodify/shared/api/platform";
import { configureStorage } from "@moodify/shared/storage";
import type { Album, Playlist, Song } from "@moodify/shared/types";
import { axiosInstance } from "./axios";
import i18n from "./i18n";
import {
  getAllUserAlbums,
  getAllUserPlaylists,
  getAllUserSongs,
  getUserItem,
} from "./offline-db";
import { useAuthStore } from "@/stores/useAuthStore";
import { useOfflineStore } from "@/stores/useOfflineStore";

if (typeof window !== "undefined") {
  configureStorage(window.localStorage);
}

configureApi({
  http: axiosInstance,
  getCurrentUserId: () => useAuthStore.getState().user?.id,
  offline: {
    isOffline: () => useOfflineStore.getState().isOffline,
    isDownloaded: (id) => useOfflineStore.getState().actions.isDownloaded(id),
    getAlbum: async (id, userId) =>
      (await getUserItem("albums", id, userId)) as Album | undefined,
    getPlaylist: async (id, userId) =>
      (await getUserItem("playlists", id, userId)) as Playlist | undefined,
    getAllAlbums: async (userId) => (await getAllUserAlbums(userId)) as Album[],
    getAllPlaylists: async (userId) =>
      (await getAllUserPlaylists(userId)) as Playlist[],
    getAllSongs: async (userId) => (await getAllUserSongs(userId)) as Song[],
  },
  showError: (message) => toast.error(message),
  translate: (key) => i18n.t(key),
});
