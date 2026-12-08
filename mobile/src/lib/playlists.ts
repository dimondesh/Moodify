/** Playlist mutations with the web's cache updates (frontend/src/stores/usePlaylistStore). */
import {
  addSongToPlaylistApi,
  createPlaylist,
  deletePlaylistApi,
  fetchOwnedPlaylists,
  removeSongFromPlaylistApi,
} from '@moodify/shared/api/playlists';
import { queryKeys } from '@moodify/shared/queryKeys';
import type { Playlist } from '@moodify/shared/types';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { removeDownload } from '@/offline/useOfflineStore';
import { toast } from '@/stores/useToastStore';

/** Every list a playlist shows up in (not the detail queries). */
export const refreshPlaylistLists = () =>
  Promise.all(
    [queryKeys.playlists.my, queryKeys.playlists.owned, queryKeys.library.summary].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );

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
