// backend/src/models/song.model.js
import mongoose from "mongoose";
import { imagesField } from "./schemas/imageVariants.schema.js";
import { SongMix } from "./songMix.model.js";
import { SongFeatures } from "./songFeatures.model.js";

const songSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    artist: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Artist",
        required: true,
      },
    ],
    albumId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Album",
      default: null,
    },
    trackNumber: {
      type: Number,
      default: null,
    },
    discNumber: {
      type: Number,
      default: null,
    },
    explicit: {
      type: Boolean,
      default: false,
    },
    imagePublicId: {
      type: String,
      default: null,
    },
    images: imagesField,
    coverAccentHex: {
      type: String,
      default: null,
    },
    canvasUrl: {
      type: String,
      default: null,
    },
    canvasPublicId: {
      type: String,
      default: null,
    },
    audioUrl: {
      type: String,
      required: true,
    },
    instrumentalAudioUrl: {
      type: String,
      default: null,
    },
    duration: {
      type: Number,
      required: true,
    },
    playCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lyrics: {
      type: String,
      default: null,
    },
    genres: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Genre",
      },
    ],
    moods: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Mood",
      },
    ],
    // GenreNode slugs, most specific first: [style, root] or [root].
    // Until phase 3 retags the catalog they are derived from the old `genres`.
    genreNodes: {
      type: [String],
      default: undefined,
    },
    // Phase 3 retag (RECS_V2): fused genre, language, kind and lyrics theme, with confidences.
    // `nodes` is [style, root], [root] or []. Nothing reads it before the RECS_V2 switch (phase 4).
    tagsV2: {
      type: {
        _id: false,
        version: Number,
        nodes: [String],
        rootConfidence: Number,
        styleConfidence: Number,
        arbiter: { type: String, default: null },
        language: { type: String, default: null },
        kind: { type: String, default: null },
        lyricsTheme: { type: String, default: null },
        at: Date,
      },
      default: undefined,
    },
    // Audio features from analysis service
    audioFeatures: {
      bpm: {
        type: Number,
        default: null,
      },
      camelot: {
        type: String,
        default: null,
      },
      beats: {
        type: [Number],
        default: [],
      },
      embedding: {
        type: [Number],
        default: null,
      },
    },
  },
  { timestamps: true },
);

songSchema.index({ title: 1 });
songSchema.index({ artist: 1 });
songSchema.index({ albumId: 1 });
// Prevent double-ingest from writing the same disc/track slot twice.
songSchema.index(
  { albumId: 1, discNumber: 1, trackNumber: 1 },
  {
    unique: true,
    partialFilterExpression: {
      albumId: { $type: "objectId" },
      discNumber: { $type: "number" },
      trackNumber: { $type: "number" },
    },
  },
);
songSchema.index({ playCount: -1 });
songSchema.index({ genres: 1 });
songSchema.index({ moods: 1 });
songSchema.index({ title: "text" });
songSchema.index({ createdAt: -1 });

// Deleting songs drops their AutoMix analysis and audio features v2
// (best effort: never blocks the delete).
async function dropSongAnalysis() {
  try {
    const ids = await this.model.find(this.getFilter()).distinct("_id");
    if (!ids.length) return;
    await SongMix.deleteMany({ song: { $in: ids } });
    await SongFeatures.deleteMany({ song: { $in: ids } });
  } catch (err) {
    console.warn("[SongAnalysis] cleanup failed:", err.message);
  }
}
songSchema.pre("deleteMany", dropSongAnalysis);
songSchema.pre("findOneAndDelete", dropSongAnalysis);

export const Song = mongoose.model("Song", songSchema);

import { registerEntityEmbeddingHooks } from "./hooks/entityEmbedding.hooks.js";
registerEntityEmbeddingHooks();
