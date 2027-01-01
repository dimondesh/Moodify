import type { Playlist, PlaylistKind, PlaylistPerson } from "../types";

const GENERATED_PLAYLIST_TYPES: PlaylistKind[] = [
  "GENRE_MIX",
  "MOOD_MIX",
  "PERSONAL_MIX",
  "ON_REPEAT",
  "DISCOVER_WEEKLY",
  "ON_REPEAT_REWIND",
  "NEW_RELEASES",
  "RADIO",
];

export function isGeneratedPlaylistType(
  type?: PlaylistKind | string | null,
): boolean {
  if (!type) return false;
  return GENERATED_PLAYLIST_TYPES.includes(type as PlaylistKind);
}

export function getPlaylistMadeForUserId(
  madeFor: Playlist["madeFor"],
): string | null {
  if (!madeFor) return null;
  if (typeof madeFor === "string") return madeFor;
  return madeFor._id ?? null;
}

export function isPlaylistMadeForUser(
  playlist: Pick<Playlist, "madeFor">,
  userId?: string | null,
): boolean {
  if (!userId) return false;
  const madeForId = getPlaylistMadeForUserId(playlist.madeFor);
  return Boolean(madeForId && madeForId === userId);
}

/** Anyone with the link may open it (backend: isPlaylistOpenByLink), so it can be shared. */
export function isPlaylistShareable(
  playlist: Pick<Playlist, "isPublic" | "type">,
): boolean {
  return playlist.isPublic || playlist.type === "RADIO";
}

/** Playlists that belong in sidebar/library via "my playlists" (not curated feed). */
export function isLibraryMyPlaylist(playlist: Pick<Playlist, "type">): boolean {
  return playlist.type === "USER_CREATED" || playlist.type === "LIKED_SONGS";
}

type Members = Pick<Playlist, "owner" | "collaborators">;

export function isPlaylistCollaborator(
  playlist: Members,
  userId?: string | null,
): boolean {
  return Boolean(
    userId &&
      playlist.collaborators?.some(
        (user) => (typeof user === "string" ? user : user._id) === userId,
      ),
  );
}

/** Adding and removing songs. The title, cover, privacy and people are the owner's. */
export function canEditPlaylistTracks(
  playlist: Members & Pick<Playlist, "type" | "isSystem">,
  userId?: string | null,
): boolean {
  if (!userId || playlist.isSystem || playlist.type === "LIKED_SONGS") {
    return false;
  }
  return (
    playlist.owner?._id === userId || isPlaylistCollaborator(playlist, userId)
  );
}

/** The collaborators as users; empty where only their ids came. */
export function playlistCollaborators(
  playlist: Pick<Playlist, "collaborators">,
): PlaylistPerson[] {
  return (playlist.collaborators ?? []).filter(
    (user): user is PlaylistPerson => typeof user !== "string",
  );
}

/** Show add/remove library control (not for own USER_CREATED, nor for a collaborator). */
export function canShowPlaylistLibraryToggle(
  playlist: Pick<Playlist, "type" | "owner" | "collaborators"> | null | undefined,
  viewerUserId?: string | null,
): boolean {
  if (!playlist || playlist.type === "LIKED_SONGS") return false;
  if (isPlaylistCollaborator(playlist, viewerUserId)) return false;
  const ownerId = playlist.owner?._id ?? playlist.owner;
  if (
    viewerUserId &&
    ownerId &&
    String(ownerId) === String(viewerUserId) &&
    playlist.type === "USER_CREATED"
  ) {
    return false;
  }
  return true;
}
