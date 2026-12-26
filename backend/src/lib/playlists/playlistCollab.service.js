import crypto from "node:crypto";
import { Playlist } from "../../models/playlist.model.js";
import { SavedPlaylist } from "../../models/savedPlaylist.model.js";
import { USER_CREATED_PLAYLIST_TYPE } from "../../constants/playlistTypes.js";
import { io } from "../core/socket.js";

export const MAX_COLLABORATORS = 50;
const INVITE_DAYS = 7;

const liveInvite = (code) => ({
  "collabInvite.code": code,
  "collabInvite.expiresAt": { $gt: new Date() },
});

/** The owner and collaborators refetch the playlist; `also` adds someone just removed. */
export const notifyPlaylistUpdated = (playlist, also = []) => {
  const users = [playlist.owner, ...(playlist.collaborators ?? []), ...also]
    .filter(Boolean)
    .map(String);
  if (!io || users.length === 0) return;
  io.to(users).emit("playlist:updated", { playlistId: String(playlist._id) });
};

/** The link's current code, or a new one when it expired or `reset` is asked. Valid for INVITE_DAYS from now. */
export const getOrCreateInvite = async (playlistId, { reset = false } = {}) => {
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  if (!reset) {
    const current = await Playlist.findOneAndUpdate(
      { _id: playlistId, "collabInvite.expiresAt": { $gt: new Date() } },
      { $set: { "collabInvite.expiresAt": expiresAt } },
      { returnDocument: "after" },
    )
      .select("+collabInvite")
      .lean();
    if (current) return current.collabInvite;
  }
  const collabInvite = {
    code: crypto.randomBytes(12).toString("base64url"),
    expiresAt,
  };
  await Playlist.updateOne({ _id: playlistId }, { $set: { collabInvite } });
  return collabInvite;
};

export const findPlaylistByInvite = (code) => Playlist.findOne(liveInvite(code));

/** @returns {Promise<{ playlistId?: string, error?: "gone" | "full" }>} */
export const joinByInvite = async (code, userId) => {
  // One atomic write: the limit and "not a member yet" hold with several people joining.
  const joined = await Playlist.findOneAndUpdate(
    {
      ...liveInvite(code),
      type: USER_CREATED_PLAYLIST_TYPE,
      owner: { $ne: userId },
      collaborators: { $ne: userId },
      [`collaborators.${MAX_COLLABORATORS - 1}`]: { $exists: false },
    },
    { $push: { collaborators: userId } },
    { returnDocument: "after" },
  ).lean();

  if (!joined) {
    const playlist = await findPlaylistByInvite(code)
      .select("owner collaborators")
      .lean();
    if (!playlist) return { error: "gone" };
    const isMember = [playlist.owner, ...(playlist.collaborators ?? [])].some(
      (id) => String(id) === String(userId),
    );
    return isMember ? { playlistId: String(playlist._id) } : { error: "full" };
  }

  await SavedPlaylist.updateOne(
    { user: userId, playlist: joined._id },
    { $setOnInsert: { addedAt: new Date() } },
    { upsert: true },
  );
  notifyPlaylistUpdated(joined);
  return { playlistId: String(joined._id) };
};

/**
 * Leaving or being removed. The songs they added stay. `closeInvite`: the old link stops
 * working, or the person removed could come straight back.
 */
export const removeCollaborator = async (
  playlistId,
  userId,
  { closeInvite = false } = {},
) => {
  const playlist = await Playlist.findOneAndUpdate(
    { _id: playlistId, collaborators: userId },
    {
      $pull: { collaborators: userId },
      ...(closeInvite && { $unset: { collabInvite: 1 } }),
    },
    { returnDocument: "after" },
  ).lean();
  if (!playlist) return false;
  await SavedPlaylist.deleteOne({ user: userId, playlist: playlistId });
  notifyPlaylistUpdated(playlist, [userId]);
  return true;
};
