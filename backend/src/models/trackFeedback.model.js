import mongoose from "mongoose";

/**
 * What a user told us about a track of a system playlist:
 * "dislike" leaves every system playlist, "hide" leaves only that one.
 * Raw signal for recommendations; likes and play events are not touched.
 */
const trackFeedbackSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    song: { type: mongoose.Schema.Types.ObjectId, ref: "Song", required: true },
    kind: { type: String, enum: ["dislike", "hide"], required: true },
    /** The mix for "hide", null for "dislike". Mixes keep their id when regenerated. */
    playlist: { type: mongoose.Schema.Types.ObjectId, ref: "Playlist", default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

trackFeedbackSchema.index({ user: 1, kind: 1, song: 1, playlist: 1 }, { unique: true });

export const TrackFeedback = mongoose.model("TrackFeedback", trackFeedbackSchema);

export const isSystemPlaylist = (playlist) =>
  Boolean(playlist?.type) && playlist.type !== "USER_CREATED";

/** Request → the key of one feedback document, or null when it isn't valid. */
export function buildFeedbackKey(userId, songId, { kind, playlistId } = {}) {
  const isId = (value) => typeof value === "string" && mongoose.isObjectIdOrHexString(value);
  if (!isId(songId)) return null;
  if (kind === "dislike") return { user: userId, song: songId, kind, playlist: null };
  if (kind === "hide" && isId(playlistId)) {
    return { user: userId, song: songId, kind, playlist: playlistId };
  }
  return null;
}

/** A system playlist's songs without the ones this user rejected. */
export function withoutRejected(songs, feedback) {
  if (!feedback.length) return songs;
  const rejected = new Set(feedback.map((f) => String(f.song)));
  return songs.filter((song) => !rejected.has(String(song._id)));
}
