#!/usr/bin/env node
/**
 * Picks ~250 songs and writes docs/recs-eval/golden.csv with draft labels for a person to
 * check. Reads the database, never writes to it. Two Gemini models label every song on their
 * own; where they disagree or aren't sure the row gets confidence=low and goes first.
 * Answers are cached next to the CSV, so a rerun doesn't pay for them again.
 *
 *   cd backend && node src/scripts/jobs/buildGoldenSet.js
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { Song } from "../../models/song.model.js";
import "../../models/artist.model.js";
import "../../models/album.model.js";
import "../../models/genre.model.js";
import {
  hasSkitTitle,
  legacyRootOf,
  ROOTS,
  sampleGolden,
  toCsv,
  UNKNOWN,
} from "../../lib/recommendations/goldenSet.js";
import { MIN_DURATION_SEC as MIX_MIN_DURATION_SEC } from "../../lib/recommendations/mixBuilder.js";

const OUT_DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const CSV_FILE = new URL("golden.csv", OUT_DIR);
const CACHE_FILE = new URL("golden-draft-cache.json", OUT_DIR);
/** The first one's answer goes into the CSV, the second one's into `note` when it differs. */
const MODELS = ["gemini-3.1-pro-preview", "gemini-3.8-flash"];
const BATCH_SIZE = 25;
const MAX_TRIES = 3;
const LYRICS_CHARS = 300;
const COLUMNS = [
  "id", "artist", "album", "title", "duration", "oldTags",
  "root", "style", "language", "isSkit", "confidence", "note", "link",
];

if (fs.existsSync(CSV_FILE)) {
  console.error("docs/recs-eval/golden.csv already exists and may have hand-made labels, not overwriting");
  process.exit(1);
}

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const songs = await Song.find()
  .select("title artist albumId duration genres")
  .populate("artist", "name")
  .populate("albumId", "title")
  .populate("genres", "name")
  .sort({ _id: 1 })
  .lean();

const sample = sampleGolden(
  songs.map((s) => ({
    id: String(s._id),
    artistIds: s.artist.map((a) => String(a._id)),
    legacyRoot: legacyRootOf(s.genres.map((g) => g.name)),
    skitCandidate: s.duration < MIX_MIN_DURATION_SEC || hasSkitTitle(s.title),
  })),
);
const lyricsById = new Map(
  (await Song.find({ _id: { $in: sample.map((s) => s.id) } }).select("lyrics").lean()).map(
    (s) => [String(s._id), (s.lyrics || "").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim()],
  ),
);
await mongoose.disconnect();

const songById = new Map(songs.map((s) => [String(s._id), s]));
const tracks = sample.map(({ id }) => {
  const s = songById.get(id);
  return {
    id,
    artist: s.artist.map((a) => a.name).join(", "),
    album: s.albumId?.title ?? "",
    title: s.title,
    duration: Math.round(s.duration),
    oldTags: s.genres.map((g) => g.name).join(" / "),
    lyrics: lyricsById.get(id),
  };
});

// --- draft labels ---

const responseSchema = {
  type: SchemaType.ARRAY,
  items: {
    type: SchemaType.OBJECT,
    properties: {
      n: { type: SchemaType.INTEGER },
      root: { type: SchemaType.STRING, format: "enum", enum: [...ROOTS, UNKNOWN] },
      language: { type: SchemaType.STRING },
      isSkit: { type: SchemaType.BOOLEAN },
      sure: { type: SchemaType.BOOLEAN },
    },
    required: ["n", "root", "language", "isSkit", "sure"],
  },
};

const promptFor = (batch) => `Label music tracks. You can't hear them: use what you know about the artist, the album and the track.

root: the genre of THIS recording, one of the list.
- hip-hop includes trap, phonk with rap, cloud rap, rap over rock or electronic beats; metal includes metalcore, deathcore, nu metal, grindcore; punk-hardcore includes emo, post-hardcore, hardcore punk; rock includes indie, alternative, shoegaze, post-punk; electronic includes house, techno, IDM, instrumental phonk; rnb-soul includes funk and neo-soul; reggae includes dancehall; latin includes reggaeton and Latin trap; pop includes K-pop, synth-pop and Afrobeats; soundtrack is a film or game score.
- A skit or an intro gets the root of its artist.
- "${UNKNOWN}" is a good answer. Never guess the genre from how a name or a title sounds.
language: ISO 639-1 code of the vocals ("ru", "en"...), "none" for an instrumental, "${UNKNOWN}" if you can't tell.
isSkit: true only if it is mostly talk, a sketch, or a short intro/outro/interlude that isn't a song. A short song is not a skit.
sure: false if you don't really know this artist or hesitate between answers.

Tracks:
${batch.map((t, n) => JSON.stringify({ n, artist: t.artist, album: t.album, title: t.title, seconds: t.duration, lyricsStart: t.lyrics.slice(0, LYRICS_CHARS) || null })).join("\n")}`;

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const cache = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) : {};

const labelBatch = async (name, batch) => {
  const model = genAI.getGenerativeModel({ model: name });
  const result = await model.generateContent({
    contents: [{ role: "user", parts: [{ text: promptFor(batch) }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema, temperature: 0 },
  });
  for (const { n, ...label } of JSON.parse(result.response.text())) {
    if (batch[n]) cache[name][batch[n].id] = label;
  }
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1));
  return result.response.usageMetadata;
};

for (const name of MODELS) {
  cache[name] ??= {};
  const usage = { input: 0, output: 0 };
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const missing = tracks.filter((t) => !cache[name][t.id]);
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      try {
        const used = await labelBatch(name, missing.slice(i, i + BATCH_SIZE));
        usage.input += used.promptTokenCount;
        usage.output += used.totalTokenCount - used.promptTokenCount;
      } catch (error) {
        console.error(`${name}, try ${attempt}: ${error.message.slice(0, 300)}`);
      }
    }
  }
  const left = tracks.filter((t) => !cache[name][t.id]).length;
  console.log(`${name}: ${tracks.length - left}/${tracks.length} labelled, tokens in ${usage.input}, out ${usage.output}`);
  if (left) {
    console.error("Some songs have no label, run the script again");
    process.exit(1);
  }
}

const FIELDS = ["root", "language", "isSkit"];
const show = (value) => (typeof value === "boolean" ? (value ? "yes" : "no") : value);
const rows = tracks.map(({ lyrics: _lyrics, ...track }) => {
  const [first, second] = MODELS.map((name) => cache[name][track.id]);
  const differ = FIELDS.filter((f) => first[f] !== second[f]);
  const sure = !differ.length && first.sure && second.sure && first.root !== UNKNOWN;
  return {
    ...track,
    root: first.root,
    style: "",
    language: first.language,
    isSkit: show(first.isSkit),
    confidence: sure ? "high" : "low",
    note:
      differ.map((f) => `${f}: ${show(second[f])}?`).join("; ") || (sure ? "" : "model not sure"),
    link: `http://localhost:5173/track/${track.id}`,
  };
});
// Rows that need a person first; the ones where the models disagree on the root on top.
const urgency = (r) => (r.note.includes("root") ? 0 : r.root === UNKNOWN ? 1 : r.confidence === "low" ? 2 : 3);
rows.sort((a, b) => urgency(a) - urgency(b) || a.artist.localeCompare(b.artist));
fs.writeFileSync(CSV_FILE, toCsv(COLUMNS, rows));

const count = (test) => rows.filter(test).length;
console.log(
  `golden.csv: ${rows.length} songs, ${count((r) => r.confidence === "low")} need a check ` +
    `(roots differ: ${count((r) => r.note.includes("root"))}, unknown root: ${count((r) => r.root === UNKNOWN)}), ` +
    `skits: ${count((r) => r.isSkit === "yes")}`,
);
