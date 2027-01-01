/** The id of a populated or plain reference. */
const refId = (ref) => (ref == null ? null : String(ref._id ?? ref));

/** @param {import("mongoose").Types.ObjectId | { _id?: unknown } | string | null | undefined} madeFor */
export function getPlaylistMadeForId(madeFor) {
  return refId(madeFor);
}

export function isPlaylistOwner(playlist, userId) {
  const ownerId = refId(playlist.owner);
  return Boolean(userId && ownerId && ownerId === String(userId));
}

export function isPlaylistCollaborator(playlist, userId) {
  return Boolean(
    userId &&
      playlist.collaborators?.some((user) => refId(user) === String(userId)),
  );
}

/** Adding and removing songs. The title, cover, privacy and people are the owner's. */
export function canEditPlaylistTracks(playlist, userId) {
  return (
    isPlaylistOwner(playlist, userId) || isPlaylistCollaborator(playlist, userId)
  );
}

/**
 * Anyone with the link may open it. A radio is one person's, so it is not public (search,
 * sitemap, public lists), but it can be shared.
 */
export function isPlaylistOpenByLink(playlist) {
  return Boolean(playlist.isPublic || playlist.type === "RADIO");
}

export function canUserViewPlaylist(playlist, viewerId) {
  if (isPlaylistOpenByLink(playlist)) return true;
  if (!viewerId) return false;
  return (
    canEditPlaylistTracks(playlist, viewerId) ||
    getPlaylistMadeForId(playlist.madeFor) === String(viewerId)
  );
}
