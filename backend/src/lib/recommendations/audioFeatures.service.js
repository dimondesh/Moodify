import fs from "node:fs";
import { SongFeatures } from "../../models/songFeatures.model.js";
import { extractAudioVector } from "../integrations/modalMuq.service.js";
import { applyHeads } from "./audioHeads.js";

export const AUDIO_MODEL = "muq-mulan-large";
export const VECTOR_VERSION = 1;

let heads = null;
export const loadHeads = () =>
  (heads ??= JSON.parse(fs.readFileSync(new URL("./heads.v2.json", import.meta.url), "utf8")));

/** The whole SongFeatures document (without the song id) for a vector. */
export const featuresFromVector = (emb) => ({
  emb,
  ...applyHeads(emb, loadHeads()),
  model: AUDIO_MODEL,
  version: VECTOR_VERSION,
  headsVersion: loadHeads().version,
});

export const upsertFeatures = (songId, features) => ({
  updateOne: { filter: { song: songId }, update: { $set: features }, upsert: true },
});

/** Ingest step: vector from Modal, heads here, one upsert. Throws if Modal is unavailable. */
export async function analyzeAndSaveSongFeatures(song) {
  const emb = await extractAudioVector(song.audioUrl);
  await SongFeatures.bulkWrite([upsertFeatures(song._id, featuresFromVector(emb))]);
}
