/** Playlist mutations with the web's cache updates (frontend/src/stores/usePlaylistStore). */
import {
  addSongToPlaylistApi,
  createPlaylist,
  deletePlaylistApi,
  fetchOwnedPlaylists,
  fetchPlaylistById,
  removeSongFromPlaylistApi,
} from '@moodify/shared/api/playlists';
import { canEditPlaylistTracks } from '@moodify/shared/lib/playlistKinds';
import { queryKeys } from '@moodify/shared/queryKeys';
import type { Playlist } from '@moodify/shared/types';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { refreshIfChanged, removeDownload, useOfflineStore } from '@/offline/useOfflineStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';

/** Every list a playlist shows up in (not the detail queries). */
export const refreshPlaylistLists = () =>
  Promise.all(
    [queryKeys.playlists.my, queryKeys.playlists.owned, queryKeys.library.summary].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );

/** The server says the playlist is gone or no longer theirs to see. */
export const isPlaylistDenied = (error: unknown) => {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === 403 || status === 404;
};

/** Someone changed a playlist this account owns or collaborates on (the socket says which). */
export async function refreshSharedPlaylist(playlistId: string) {
  const queryKey = queryKeys.playlists.detail(playlistId);
  void refreshPlaylistLists();
  const downloaded = useOfflineStore.getState().downloadedItemIds.has(playlistId);
  if (!downloaded && !queryClient.getQueryData(queryKey)) return;
  try {
    const playlist = await queryClient.fetchQuery({
      queryKey,
      queryFn: () => fetchPlaylistById(playlistId),
      staleTime: 0,
    });
    refreshIfChanged(playlist);
  } catch (error) {
    if (!isPlaylistDenied(error)) return;
    removeDownload(playlistId);
    // Drops what an open page still shows.
    await queryClient.resetQueries({ queryKey, exact: true });
  }
}

/** After a lost connection: its events are gone, so the open and shared playlists refetch. */
export function refreshSharedPlaylists() {
  const userId = useAuthStore.getState().user?.id;
  queryClient
    .getQueryCache()
    .findAll({ queryKey: ['playlists'] })
    .forEach((query) => {
      const playlist = query.state.data as Playlist | undefined;
      if (query.queryKey.length !== 2 || !playlist?._id) return;
      if (!canEditPlaylistTracks(playlist, userId)) return;
      if (query.isActive() || playlist.collaborators?.length) {
        void refreshSharedPlaylist(playlist._id);
      }
    });
}

/** "My playlist #N", as the web's quick create. Returns the new id. */
export async function quickCreatePlaylist(): Promise<string | null> {
  try {
    const owned = await queryClient.fetchQuery({
      queryKey: queryKeys.playlists.owned,
      queryFn: fetchOwnedPlaylists,
    });
    const title = i18n.t('pages.playlist.quickCreateName', { n: owned.length + 1 });
    const playlist = await createPlaylist(title, '', false, null);
    void refreshPlaylistLists();
    return playlist._id;
  } catch {
    toast.error(i18n.t('pages.playlist.form.saveError'));
    return null;
  }
}

export async function addSongToPlaylist(playlistId: string, songId: string) {
  try {
    await addSongToPlaylistApi(playlistId, songId);
    await queryClient.invalidateQueries({ queryKey: queryKeys.playlists.detail(playlistId) });
    void refreshPlaylistLists();
    toast.show(i18n.t('player.addedToPlaylist'));
  } catch {
    toast.error(i18n.t('player.playlistUpdateError'));
  }
}

export async function removeSongFromPlaylist(playlistId: string, songId: string) {
  try {
    await removeSongFromPlaylistApi(playlistId, songId);
    queryClient.setQueryData<Playlist>(queryKeys.playlists.detail(playlistId), (cached) =>
      cached ? { ...cached, songs: cached.songs.filter((s) => s._id !== songId) } : cached,
    );
    void refreshPlaylistLists();
    toast.show(i18n.t('player.removedFromPlaylist'));
  } catch {
    toast.error(i18n.t('player.playlistUpdateError'));
  }
}

/** `leave` runs between the request and dropping the cache, so the page does not refetch a 404. */
export async function deletePlaylist(playlistId: string, leave: () => void) {
  try {
    await deletePlaylistApi(playlistId);
    removeDownload(playlistId);
    leave();
    queryClient.removeQueries({ queryKey: queryKeys.playlists.detail(playlistId) });
    void refreshPlaylistLists();
    // "Recently listened" on Home may still show it.
    void queryClient.invalidateQueries({ queryKey: ['home'] });
  } catch {
    toast.error(i18n.t('player.playlistUpdateError'));
  }
}
