import mongoose from "mongoose";
import { imagesField } from "./schemas/imageVariants.schema.js";
import { genrePriorsField } from "./schemas/genrePrior.schema.js";

const artistSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    imagePublicId: {
      type: String,
    },
    images: imagesField,
    coverAccentHex: {
      type: String,
      default: null,
    },
    bio: {
      type: String,
      required: false,
      default: "",
    },
    genreNodes: genrePriorsField,
    embedding: {
      type: [Number],
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

artistSchema.index({ name: 1 });

export const Artist = mongoose.model("Artist", artistSchema);
