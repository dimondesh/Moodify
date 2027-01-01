import { getApiPlatform, http, isOffline } from "./platform";
import type { Playlist, PlaylistInvitePreview, Song } from "../types";
import { isLibraryMyPlaylist } from "../lib/playlistKinds";
import type { SmartShuffleRepeatMode } from "../lib/smartShuffleContext";

/** A cover to upload: a `File` on the web, a picked file's descriptor in React Native. */
export type UploadImage = Blob | { uri: string; name: string; type: string };

export async function fetchMyPlaylists(): Promise<Playlist[]> {
  const { offline, getCurrentUserId } = getApiPlatform();
  const currentUserId = getCurrentUserId();
  if (!currentUserId) return [];

  if (offline?.isOffline()) {
    console.log("[Offline] Fetching 'My Playlists' from IndexedDB.");
    const allPlaylists = await offline.getAllPlaylists(currentUserId);
    return allPlaylists.filter(
      (pl: Playlist) =>
        pl.owner?._id === currentUserId && isLibraryMyPlaylist(pl),
    );
  }

  const response = await http().get("/playlists/my");
  return response.data;
}

export async function fetchOwnedPlaylists(): Promise<Playlist[]> {
  const { offline, getCurrentUserId } = getApiPlatform();
  const currentUserId = getCurrentUserId();
  if (!currentUserId) return [];

  if (offline?.isOffline()) {
    const allPlaylists = await offline.getAllPlaylists(currentUserId);
    return allPlaylists.filter(
      (p) => p.owner?._id === currentUserId && p.type === "USER_CREATED",
    );
  }

  const response = await http().get("/library/playlists/owned");
  return response.data;
}

export async function fetchPlaylistById(playlistId: string): Promise<Playlist> {
  const { offline, getCurrentUserId, showError } = getApiPlatform();
  const userId = getCurrentUserId();

  if (offline?.isDownloaded(playlistId) && userId) {
    console.log(`[Offline] Playlist from IndexedDB: ${playlistId}`);
    const localPlaylist = await offline.getPlaylist(playlistId, userId);
    if (localPlaylist) return localPlaylist;
  }

  if (offline?.isOffline()) {
    const errorMsg = "Этот плейлист не скачан и недоступен в офлайн-режиме.";
    showError?.(errorMsg);
    throw new Error(errorMsg);
  }

  const res = await http().get(`/playlists/${playlistId}`);
  return res.data;
}

export async function fetchPlaylistRecommendations(
  playlistId: string,
): Promise<Song[] | null> {
  if (isOffline()) {
    return null;
  }
  const response = await http().get(
    `/playlists/${playlistId}/recommendations`,
  );
  const data = response.data;
  return Array.isArray(data) ? data : null;
}

export interface FetchPlaylistSmartShuffleOptions {
  repeatMode?: SmartShuffleRepeatMode;
  limit?: number;
}

export async function fetchPlaylistSmartShuffle(
  playlistId: string,
  options?: FetchPlaylistSmartShuffleOptions,
): Promise<Song[]> {
  if (isOffline()) {
    return [];
  }
  const params = new URLSearchParams();
  if (options?.limit != null) {
    params.set("limit", String(options.limit));
  }
  if (options?.repeatMode && options.repeatMode !== "default") {
    params.set("repeatMode", options.repeatMode);
  }
  const query = params.toString();
  const url = query
    ? `/playlists/${playlistId}/smart-shuffle?${query}`
    : `/playlists/${playlistId}/smart-shuffle`;
  const response = await http().get(url);
  return Array.isArray(response.data) ? response.data : [];
}

export type RadioKind = "song" | "artist";

/** The user's radio of a song or an artist; the server makes it on the first request. */
export async function openRadioApi(
  kind: RadioKind,
  id: string,
): Promise<{ playlistId: string }> {
  const response = await http().post("/playlists/radio", { kind, id });
  return response.data;
}

export async function fetchPublicPlaylists(): Promise<Playlist[]> {
  if (isOffline()) return [];
  const response = await http().get("/playlists/public");
  return response.data;
}

export async function fetchRecommendedPlaylists(): Promise<Playlist[]> {
  if (isOffline()) return [];
  const response = await http().get(
    "/users/me/recommendations/playlists",
  );
  return response.data;
}

export async function createPlaylistFromSong(
  songId: string,
  title: string,
): Promise<Playlist> {
  const response = await http().post("/playlists/from-song", {
    title,
    initialSongId: songId,
  });
  return response.data;
}

export async function createPlaylist(
  title: string,
  description: string,
  isPublic: boolean,
  imageFile?: UploadImage | null,
): Promise<Playlist> {
  const formData = new FormData();
  formData.append("title", title);
  formData.append("description", description);
  formData.append("isPublic", String(isPublic));
  if (imageFile) {
    formData.append("image", imageFile as Blob);
  }
  const response = await http().post("/playlists", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data;
}

export async function updatePlaylistApi(
  id: string,
  title: string,
  description: string,
  isPublic: boolean,
  imageFile?: UploadImage | null,
  removeImage?: boolean,
): Promise<Playlist> {
  const formData = new FormData();
  formData.append("title", title);
  formData.append("description", description);
  formData.append("isPublic", String(isPublic));
  if (imageFile) {
    formData.append("image", imageFile as Blob);
  } else if (removeImage) {
    formData.append("removeImage", "true");
  }
  const response = await http().put(`/playlists/${id}`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data;
}

export async function deletePlaylistApi(id: string): Promise<void> {
  await http().delete(`/playlists/${id}`);
}

export async function addSongToPlaylistApi(
  playlistId: string,
  songId: string,
  allowDuplicate = false,
): Promise<{ playlist?: Playlist }> {
  const response = await http().post(`/playlists/${playlistId}/songs`, {
    songId,
    allowDuplicate,
  });
  return response.data;
}

export async function removeSongFromPlaylistApi(
  playlistId: string,
  songId: string,
): Promise<void> {
  await http().delete(`/playlists/${playlistId}/songs/${songId}`);
}

/** The code of the invite link; `reset` makes the old link stop working. */
export async function createPlaylistInvite(
  playlistId: string,
  reset = false,
): Promise<{ code: string; expiresAt: string }> {
  const response = await http().post(`/playlists/${playlistId}/invite`, {
    reset,
  });
  return response.data;
}

export async function fetchPlaylistInvite(
  code: string,
): Promise<PlaylistInvitePreview> {
  const response = await http().get(
    `/playlists/invites/${encodeURIComponent(code)}`,
  );
  return response.data;
}

export async function joinPlaylistApi(
  code: string,
): Promise<{ playlistId: string }> {
  const response = await http().post(
    `/playlists/invites/${encodeURIComponent(code)}/join`,
  );
  return response.data;
}

/** Removes someone (the owner) or leaves (yourself). */
export async function removeCollaboratorApi(
  playlistId: string,
  userId: string,
): Promise<void> {
  await http().delete(`/playlists/${playlistId}/collaborators/${userId}`);
}

export async function togglePlaylistInUserLibraryApi(
  playlistId: string,
): Promise<{ isAdded: boolean; message?: string }> {
  const response = await http().post("/api/library/playlists/toggle", {
    playlistId,
  });
  return response.data;
}

export async function addPlaylistLikeApi(playlistId: string): Promise<void> {
  await http().post(`/playlists/${playlistId}/like`);
}

export async function removePlaylistLikeApi(playlistId: string): Promise<void> {
  await http().delete(`/playlists/${playlistId}/unlike`);
}

export async function toggleSongLikeApi(
  songId: string,
): Promise<{ playlistId?: string }> {
  const res = await http().post("/library/songs/toggle-like", {
    songId,
  });
  return res.data;
}
