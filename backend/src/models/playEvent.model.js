import mongoose from "mongoose";

/** A manual change with less than this played is a skip. Only set here. */
const SKIP_UNDER_SEC = 30;

/**
 * One playthrough of a song: how much of it was really played and whether the
 * user skipped it. Raw signal for recommendations; ListenHistory and playCount
 * stay the source for history and charts.
 */
const playEventSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    song: { type: mongoose.Schema.Types.ObjectId, ref: "Song", required: true },
    listenedSec: { type: Number, required: true },
    durationSec: { type: Number, default: 0 },
    skipped: { type: Boolean, required: true },
    context: {
      // Strings on purpose: virtual playlists ("liked") are not ObjectIds.
      type: { type: String },
      entityId: { type: String },
    },
    playedAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

playEventSchema.index({ user: 1, playedAt: -1 });
playEventSchema.index({ song: 1, playedAt: -1 });

export const PlayEvent = mongoose.model("PlayEvent", playEventSchema);

const shortString = (value) =>
  typeof value === "string" && value.length <= 64 ? value : undefined;

/** Request body → document, or null when it isn't a play. */
export function buildPlayEvent(userId, song, body) {
  const listened = body?.listenedSec;
  if (typeof listened !== "number" || !(listened > 0) || listened > 86400) {
    return null;
  }
  const type = shortString(body.context?.type);
  return {
    user: userId,
    song: song._id,
    listenedSec: listened,
    durationSec: song.duration || 0,
    skipped: body.manual === true && listened < SKIP_UNDER_SEC,
    context: type
      ? { type, entityId: shortString(body.context.entityId) }
      : undefined,
  };
}
