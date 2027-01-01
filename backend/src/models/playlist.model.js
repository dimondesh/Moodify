import mongoose from "mongoose";
import { registerPlaylistHooks } from "./hooks/entityEmbedding.hooks.js";
import { CDN_DEFAULT_ALBUM_COVER } from "../constants/cdn.js";
import { imagesField } from "./schemas/imageVariants.schema.js";
import { localizedNamesSchema } from "./schemas/localizedNames.schema.js";

const playlistSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    imagePublicId: { type: String, default: null },
    images: imagesField,
    coverAccentHex: { type: String, default: null },

    // owner === null — системные/сгенерированные плейлисты (Moodify Music как автор)
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    madeFor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // In order. addedBy and addedAt are null when unknown and in generated playlists.
    // Documents may still hold the old `songs` id list until it is dropped.
    // Clients get a flat `songs`: lib/playlists/playlistTracks.js.
    // No default for the two lists: save() would write an empty one over what other
    // people added since the document was read.
    tracks: {
      type: [
        {
          _id: false,
          song: { type: mongoose.Schema.Types.ObjectId, ref: "Song" },
          addedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
          },
          addedAt: { type: Date, default: null },
        },
      ],
      default: undefined,
    },

    // People who may add and remove songs. Indexed by migrate:playlist-tracks.
    collaborators: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      default: undefined,
    },
    // Whoever has the code can join: never part of a normal read.
    collabInvite: {
      type: new mongoose.Schema(
        { code: String, expiresAt: Date },
        { _id: false },
      ),
      select: false,
    },

    isPublic: { type: Boolean, default: false },

    // --- МАГИЯ УНИФИКАЦИИ ---
    type: {
      type: String,
      enum: [
        "USER_CREATED", // Обычный плейлист юзера
        "GENRE_MIX", // Глобальный микс по жанру
        "MOOD_MIX", // Глобальный микс по настроению
        "PERSONAL_MIX", // Daily Mix юзера
        "ON_REPEAT", // Часто слушаемое
        "DISCOVER_WEEKLY", // Новое для юзера
        "ON_REPEAT_REWIND", // Старое любимое
        "NEW_RELEASES", // Радар новинок
        "RADIO", // Радио трека или артиста, см. radio.service.js
      ],
      default: "USER_CREATED",
    },

    // Флаг блокировки для фронтенда (запрещает менять название/картинку/удалять)
    isSystem: { type: Boolean, default: false },

    // Поля для глобальных миксов (раньше были в Mix)
    sourceName: { type: String }, // Например, "Phonk", "Sad"
    sourceId: { type: mongoose.Schema.Types.ObjectId },
    // Radios: "song:<id>" or "artist:<id>", sourceId is that song or artist.
    // Daily mixes: taste cluster, "<node slug>" or "<node slug>#2". sourceId is the GenreNode.
    sourceKey: { type: String },
    localizedNames: localizedNamesSchema,

    lastGeneratedAt: { type: Date, default: Date.now },

    embedding: {
      type: [Number],
      default: null,
      index: true,
    },
  },
  { timestamps: true },
);

// Оптимизированные индексы для мгновенной выборки
playlistSchema.index({ owner: 1, type: 1 });
playlistSchema.index({ madeFor: 1, type: 1 });
playlistSchema.index({ type: 1, isPublic: 1 });
playlistSchema.index({ title: "text" });

registerPlaylistHooks(playlistSchema);

export const Playlist = mongoose.model("Playlist", playlistSchema);
