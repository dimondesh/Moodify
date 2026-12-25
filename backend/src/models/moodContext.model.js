// A mood / activity collection ("Workout", "Sad"). It is a rule over audio axes and
// genre roots, not a tag on songs. Seeded from lib/recommendations/taxonomy.json.

import mongoose from "mongoose";
import { localizedNamesSchema } from "./schemas/localizedNames.schema.js";

const moodContextSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true },
  order: { type: Number, default: 0 },
  localizedNames: localizedNamesSchema,
  axes: { type: mongoose.Schema.Types.Mixed, default: {} },
  filters: { type: mongoose.Schema.Types.Mixed, default: {} },
  audioPrompts: { type: [String], default: [] },
});

export const MoodContext = mongoose.model("MoodContext", moodContextSchema);
