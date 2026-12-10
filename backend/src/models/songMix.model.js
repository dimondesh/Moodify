// AutoMix analysis of a song (analyzer/mix.py): beat grid, phrases, sections,
// energy. Kept out of Song so song lists don't carry ~5 KB of arrays each; the
// mobile app reads it from GET /api/songs/:id/mix when AutoMix is on.
import mongoose from "mongoose";

const songMixSchema = new mongoose.Schema(
  {
    song: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Song",
      required: true,
      unique: true,
    },
    /** MIX_VERSION in analyzer/mix.py: lets a new analysis replace old rows. */
    version: { type: Number, required: true },
    /** The analysis as the analyzer returned it (times in seconds). */
    mix: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true, minimize: false },
);

export const SongMix = mongoose.model("SongMix", songMixSchema);
