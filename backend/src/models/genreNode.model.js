// A node of the genre tree (root → style). Seeded from lib/recommendations/taxonomy.json
// by scripts/migrations/seedTaxonomy.js; replaces the free-text Genre in v2.

import mongoose from "mongoose";
import { localizedNamesSchema } from "./schemas/localizedNames.schema.js";

const genreNodeSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true },
  parent: { type: String, default: null },
  level: { type: Number, required: true },
  localizedNames: localizedNamesSchema,
  // What belongs here, for the labelling prompts.
  scope: { type: String, default: "" },
  audioPrompts: { type: [String], default: [] },
  // Fewer songs than this: no hub and no mix, the songs count for the parent.
  minTracks: { type: Number, default: 25 },
});

export const GenreNode = mongoose.model("GenreNode", genreNodeSchema);
