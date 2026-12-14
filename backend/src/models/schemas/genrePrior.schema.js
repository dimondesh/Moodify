import mongoose from "mongoose";

// What is known about the genre of an artist or an album: GenreNode slugs, most confident
// first. [] means looked up and unknown; no field means not looked up yet.
const genrePriorSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true },
    confidence: { type: Number, required: true },
    // "musicbrainz" or the Gemini model that named it.
    sources: { type: [String], default: [] },
  },
  { _id: false },
);

export const genrePriorsField = { type: [genrePriorSchema], default: undefined };
