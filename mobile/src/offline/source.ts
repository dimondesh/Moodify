/** What @moodify/shared reads while offline. */
import type { OfflineDataSource } from '@moodify/shared/api/platform';
import type { Album, Playlist, Song } from '@moodify/shared/types';
import { useAuthStore } from '@/stores/useAuthStore';
import * as db from './db';
import { isOffline } from './network';

export const offlineDataSource: OfflineDataSource = {
  isOffline,
  // Online the server stays the truth: a downloaded copy is only read offline.
  isDownloaded: (id) => {
    const userId = useAuthStore.getState().user?.id;
    return isOffline() && Boolean(userId && db.getItem(userId, id));
  },
  getAlbum: async (id, userId) => db.getItem(userId, id) as unknown as Album | undefined,
  getPlaylist: async (id, userId) => db.getItem(userId, id) as unknown as Playlist | undefined,
  getAllAlbums: async (userId) => db.getItems(userId, 'albums').map((i) => i.item as unknown as Album),
  getAllPlaylists: async (userId) =>
    db.getItems(userId, 'playlists').map((i) => i.item as unknown as Playlist),
  getAllSongs: async (userId) => downloadedSongs(userId),
};

export function downloadedSongs(userId: string): Song[] {
  const songs = new Map<string, Song>();
  db.getItems(userId).forEach(({ item }) => item.songs.forEach((s) => songs.set(s._id, s)));
  return [...songs.values()];
}
