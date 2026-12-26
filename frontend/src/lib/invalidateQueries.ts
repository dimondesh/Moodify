import { queryClient } from "@/lib/queryClient";
import { queryKeys } from "@moodify/shared/queryKeys";
import { canEditPlaylistTracks } from "@moodify/shared/lib/playlistKinds";
import type { Playlist } from "@moodify/shared/types";
import { axiosInstance } from "@/lib/axios";
import { useAuthStore } from "@/stores/useAuthStore";
import { useLibraryStore } from "@/stores/useLibraryStore";
import { useOfflineStore } from "@/stores/useOfflineStore";

export function invalidateArtists() {
  return queryClient.invalidateQueries({ queryKey: queryKeys.artists });
}

export function invalidatePlaylistLists() {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.playlists.my }),
    queryClient.invalidateQueries({ queryKey: queryKeys.playlists.owned }),
  ]);
}

export function invalidatePlaylistDetail(playlistId: string) {
  return queryClient.invalidateQueries({
    queryKey: queryKeys.playlists.detail(playlistId),
  });
}

/** The library page and the sidebar: the store beside the queries. */
export function refreshPlaylistLibrary() {
  return Promise.all([
    invalidatePlaylistLists(),
    useLibraryStore.getState().fetchLibrary({ silent: true }),
  ]);
}

/** Left, or removed from it: nothing of the playlist stays on this device. */
export async function forgetPlaylist(playlistId: string) {
  const { isDownloaded, cancelDownload, deleteItem } =
    useOfflineStore.getState().actions;
  cancelDownload(playlistId);
  if (!isDownloaded(playlistId)) return;
  const title =
    queryClient.getQueryData<Playlist>(queryKeys.playlists.detail(playlistId))
      ?.title ?? "";
  await deleteItem(playlistId, "playlists", title);
}

const waitingForDownload = new Set<string>();

/** Downloads the current songs. Changes during a running download get one more run after it. */
async function syncDownload(playlistId: string) {
  if (waitingForDownload.has(playlistId)) return;
  waitingForDownload.add(playlistId);
  await new Promise<void>((resolve) => {
    const idle = () =>
      !useOfflineStore.getState().downloadingItemIds.has(playlistId);
    if (idle()) return resolve();
    const stop = useOfflineStore.subscribe(() => {
      if (!idle()) return;
      stop();
      resolve();
    });
  });
  waitingForDownload.delete(playlistId);
  const { isDownloaded, downloadItem } = useOfflineStore.getState().actions;
  if (!isDownloaded(playlistId)) return;
  await downloadItem(playlistId, "playlists").catch((error) =>
    console.warn("Shared playlist download:", error),
  );
}

/** After someone's change: the page, its download and the lists. */
export async function refreshSharedPlaylist(playlistId: string) {
  const queryKey = queryKeys.playlists.detail(playlistId);
  const { actions, downloadingItemIds } = useOfflineStore.getState();
  if (
    actions.isDownloaded(playlistId) ||
    downloadingItemIds.has(playlistId)
  ) {
    // The query reads a downloaded playlist from the device, so ask the server here.
    try {
      const { data } = await axiosInstance.get<Playlist>(
        `/playlists/${playlistId}`,
      );
      queryClient.setQueryData<Playlist>(queryKey, (old) => old && data);
      void syncDownload(playlistId);
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response
        ?.status;
      if (status === 403 || status === 404) {
        await forgetPlaylist(playlistId);
        void queryClient.invalidateQueries({ queryKey, exact: true });
      }
    }
  } else {
    // exact: the recommendations below the playlist must not reshuffle.
    void queryClient.invalidateQueries({ queryKey, exact: true });
  }
  await refreshPlaylistLibrary();
}

/** After a lost connection: its events are gone, so the open and shared playlists refetch. */
export function refreshSharedPlaylists() {
  const userId = useAuthStore.getState().user?.id;
  queryClient
    .getQueryCache()
    .findAll({ queryKey: ["playlists"] })
    .forEach((query) => {
      const playlist = query.state.data as Playlist | undefined;
      if (query.queryKey.length !== 2 || !playlist?._id) return;
      if (!canEditPlaylistTracks(playlist, userId)) return;
      if (query.isActive() || playlist.collaborators?.length) {
        void refreshSharedPlaylist(playlist._id);
      }
    });
}

export function invalidateHomeBootstrap(authKey: string) {
  return queryClient.invalidateQueries({
    queryKey: queryKeys.home.bootstrap(authKey),
  });
}

export function invalidateListenHistory() {
  return queryClient.invalidateQueries({ queryKey: queryKeys.listenHistory });
}
