import mongoose from "mongoose";
import { localizedNamesSchema } from "./schemas/localizedNames.schema.js";
import { imagesField } from "./schemas/imageVariants.schema.js";

const previewCoverSchema = new mongoose.Schema(
  {
    entityType: {
      type: String,
      enum: ["album", "artist"],
      required: true,
    },
    images: imagesField,
    imagePublicId: {
      type: String,
      default: null,
    },
    coverAccentHex: {
      type: String,
      default: null,
    },
  },
  { _id: false },
);

const idList = (ref) => [{ type: mongoose.Schema.Types.ObjectId, ref }];

// One per genre root ("Genre", categoryId is a GenreNode) and per mood context ("Mood",
// categoryId is a MoodContext). The two type names are what shipped clients know.
const hubSchema = new mongoose.Schema(
  {
    categoryType: {
      type: String,
      enum: ["Genre", "Mood"],
      required: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    slug: { type: String, default: null },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    localizedNames: localizedNamesSchema,
    order: { type: Number, default: 0 },
    trackCount: {
      type: Number,
      default: 0,
    },
    accentColor: {
      type: String,
      required: true,
    },
    songIds: idList("Song"),
    albumIds: idList("Album"),
    artistIds: idList("Artist"),
    playlistIds: idList("Playlist"),
    // Chips of a genre hub, biggest first.
    styles: [{ _id: false, slug: String, localizedNames: localizedNamesSchema, trackCount: Number }],
    languages: [{ _id: false, code: String, trackCount: Number }],
    // The page without a chosen chip: a shelf of albums for each of the biggest styles.
    styleSections: [{ _id: false, slug: String, albumIds: idList("Album") }],
    previewCovers: {
      type: [previewCoverSchema],
      default: [],
    },
    generatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true },
);

hubSchema.index({ categoryType: 1, categoryId: 1 }, { unique: true });
hubSchema.index({ generatedAt: -1 });

export const Hub = mongoose.model("Hub", hubSchema);
