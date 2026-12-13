#!/usr/bin/env node
/**
 * Mood reference for choosing how the axes are computed (phase 2B): two Gemini models rate the
 * golden and control songs from what they know about them. Nobody checked it by ear, so it only
 * ranks the methods. Reads the database, writes docs/recs-eval/phase2/mood-ref.json.
 *
 *   cd backend && node src/scripts/jobs/draftGoldenMoods.js
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { SchemaType } from "@google/generative-ai";
import { Song } from "../../models/song.model.js";
import { LABEL_MODELS, labelWithModels } from "../../lib/recommendations/geminiLabels.js";

const DIR = new URL("../../../../docs/recs-eval/phase2/", import.meta.url);
const LYRICS_CHARS = 600;
const AXES = {
  energy: "1 = very quiet and slow, 5 = very loud, fast, intense",
  valence: "1 = very sad, dark or sinister, 5 = very happy, bright, playful",
  aggression: "1 = very gentle, 5 = furious, violent",
  danceability: "1 = no steady beat to move to, 5 = made for the dance floor",
  acousticness: "1 = fully electronic production, 5 = fully acoustic instruments",
};
const CONTEXTS = {
  sad: "someone sad would play it: melancholic, emotional",
  goodMood: "uplifting, feel-good",
  romance: "romantic or intimate love song",
  nightDrive: "moody, nocturnal, steady: fits driving at night",
};

const pool = JSON.parse(fs.readFileSync(new URL("pool.json", DIR), "utf8")).filter((s) => s.golden || s.control);
await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const lyrics = new Map(
  (await Song.find({ _id: { $in: pool.map((s) => s.id) } }).select("lyrics").lean()).map((s) => [
    String(s._id),
    (s.lyrics || "").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim(),
  ]),
);
await mongoose.disconnect();

const describe = (entries) => Object.entries(entries).map(([name, text]) => `- ${name}: ${text}`).join("\n");
const answers = await labelWithModels({
  items: pool.map((song) => ({ key: song.id, song })),
  batchSize: 25,
  cacheFile: new URL("mood-cache.json", DIR),
  fields: {
    known: { type: SchemaType.BOOLEAN },
    ...Object.fromEntries(Object.keys(AXES).map((a) => [a, { type: SchemaType.INTEGER }])),
    ...Object.fromEntries(Object.keys(CONTEXTS).map((c) => [c, { type: SchemaType.BOOLEAN }])),
  },
  promptFor: (batch) => `Rate how music tracks SOUND. You can't hear them: use what you know about the artist, the album and the track.

Integers from 1 to 5:
${describe(AXES)}

Yes or no:
${describe(CONTEXTS)}

- Judge the sound of THIS recording; a dark lyric over a cheerful beat is still cheerful.
- known: false if you don't really know how this track or this artist sounds. Still give your best guess.

Tracks:
${batch.map(({ song }, n) => JSON.stringify({ n, artist: song.artists.join(", "), title: song.title, root: song.root, seconds: Math.round(song.duration), lyricsStart: lyrics.get(song.id)?.slice(0, LYRICS_CHARS) || null })).join("\n")}`,
});

fs.writeFileSync(
  new URL("mood-ref.json", DIR),
  JSON.stringify(Object.fromEntries(pool.map((s) => [s.id, LABEL_MODELS.map((m) => answers[m][s.id])])), null, 1),
);
console.log(`mood-ref.json: ${pool.length} songs, known to both models: ${pool.filter((s) => LABEL_MODELS.every((m) => answers[m][s.id].known)).length}`);
