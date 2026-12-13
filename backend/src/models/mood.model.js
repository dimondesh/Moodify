// backend/src/models/mood.model.js

import mongoose from "mongoose";
import { localizedNamesSchema } from "./schemas/localizedNames.schema.js";

const moodSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  localizedNames: localizedNamesSchema,
  // Where this old tag goes in the v2 tree: a GenreNode slug or a MoodContext slug.
  taxonomyNode: String,
  taxonomyContext: String,
  // Усреднённый вектор (центроид) на основе треков этой категории
  embedding: {
    type: [Number],
    default: null,
  },
});

export const Mood = mongoose.model("Mood", moodSchema);
