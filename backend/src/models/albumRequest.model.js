import mongoose from "mongoose";

/** A user's request to add an album by its Spotify link. */
const albumRequestSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    spotifyAlbumId: { type: String, required: true },
    status: {
      type: String,
      enum: ["processing", "success", "failed"],
      default: "processing",
    },
    album: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Album",
      default: null,
    },
    /** Kept here too: a failed ingest deletes its album. */
    title: { type: String, default: null },
    artistName: { type: String, default: null },
    coverUrl: { type: String, default: null },
    /** Tracks that could not be downloaded, when that is why it failed. */
    missingTracks: [String],
    /** Taken off the user's list; still counts towards the daily limit. */
    hidden: { type: Boolean, default: false },
  },
  { timestamps: true },
);

albumRequestSchema.index({ user: 1, createdAt: -1 });

export const AlbumRequest = mongoose.model("AlbumRequest", albumRequestSchema);
