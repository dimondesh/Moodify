import mongoose from "mongoose";

/**
 * Audio features v2 of a song, one document per song. Apart from Song on purpose: ~7 KB
 * that must not travel with songs into API responses or aggregations.
 */
const scoreSchema = new mongoose.Schema(
  { slug: { type: String, required: true }, p: { type: Number, required: true } },
  { _id: false },
);

const songFeaturesSchema = new mongoose.Schema(
  {
    song: { type: mongoose.Schema.Types.ObjectId, ref: "Song", required: true, unique: true },
    // MuQ-MuLan, unit length, not centred (the catalog mean is in heads.v2.json).
    emb: { type: [Number], required: true },
    nodes: [scoreSchema],
    roots: [scoreSchema],
    axes: {
      energy: Number,
      valence: Number,
      aggression: Number,
      danceability: Number,
      acousticness: Number,
    },
    speech: Number,
    instrumental: Number,
    model: { type: String, required: true },
    // Changes with the vector (needs Modal) / with the heads (recomputed locally).
    version: { type: Number, required: true },
    headsVersion: { type: Number, required: true },
  },
  { timestamps: true },
);

export const SongFeatures = mongoose.model("SongFeatures", songFeaturesSchema);
