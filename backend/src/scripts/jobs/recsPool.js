#!/usr/bin/env node
/**
 * The fixed pool of songs the candidate audio models are compared on (phase 2): the golden
 * set, the control pairs from 0B and a random sample with every root's share of the catalog.
 * Reads the database, never writes to it. An existing pool is kept: all vectors belong to it.
 *
 *   cd backend && node src/scripts/jobs/recsPool.js
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";
import "../../models/artist.model.js";
import { parseCsv, readGoldenLabels, seededRandom } from "../../lib/recommendations/goldenSet.js";
import { samplePool } from "../../lib/recommendations/blindTest.js";
import { MIN_DURATION_SEC as MIX_MIN_DURATION_SEC } from "../../lib/recommendations/mixBuilder.js";

const EVAL_DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const POOL_FILE = new URL("phase2/pool.json", EVAL_DIR);
const POOL_SIZE = 1000;
/** Songs that must not land in one mix (journal, 0B): every one of them is also a blind test source. */
const CONTROLS = [
  ["Ken Carson", "Jennifer's Body"],
  ["Ghostemane", "Avatar"],
  ["Arctic Monkeys", "R U Mine?"],
  ["Behemoth", "Solve"],
  ["The Weeknd", "Rockin'"],
  ["Dua Lipa", "Houdini"],
  ["VISXGE", "BOROS"],
  ["Rich Amiri", "COUNT MY BANDZ"],
  ["Платина", "Трап Дом"],
];

if (fs.existsSync(POOL_FILE)) {
  console.error("docs/recs-eval/phase2/pool.json already exists, not overwriting");
  process.exit(1);
}

const golden = readGoldenLabels(parseCsv(fs.readFileSync(new URL("golden.csv", EVAL_DIR), "utf8")));
const goldenRows = parseCsv(fs.readFileSync(new URL("golden.csv", EVAL_DIR), "utf8"));
const goldenById = new Map(
  golden.map((g, i) => [g.id, { ...g, style: goldenRows[i].style.trim().toLowerCase() }]),
);

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const songs = await Song.find()
  .select("title artist duration audioUrl genreNodes")
  .populate("artist", "name")
  .sort({ _id: 1 })
  .lean();
await mongoose.disconnect();

const known = (value) => (value && value !== "unknown" && value !== "none" ? value : null);
const tracks = songs.map((song) => {
  const id = String(song._id);
  const label = goldenById.get(id);
  const nodes = song.genreNodes ?? [];
  return {
    id,
    title: song.title,
    artists: song.artist.map((a) => a.name),
    artistIds: song.artist.map((a) => String(a._id)),
    duration: song.duration,
    url: song.audioUrl,
    golden: Boolean(label),
    // The checked label for golden songs, the old tags mapped onto the tree for the rest.
    root: label ? label.root : (nodes.at(-1) ?? null),
    style: label ? known(label.style) : nodes.length > 1 ? nodes[0] : null,
  };
});

const lower = (text) => text.toLowerCase();
const controls = CONTROLS.map(([artist, title]) => {
  const found = tracks.find(
    (t) =>
      t.artists.some((name) => lower(name) === lower(artist)) &&
      lower(t.title).replaceAll("’", "'").startsWith(lower(title)),
  );
  if (!found) console.warn(`control track not found: ${artist} - ${title}`);
  else found.control = true;
  return found;
}).filter(Boolean);

const fixed = tracks.filter((t) => t.golden || t.control);
const sample = samplePool(
  tracks.filter((t) => !t.golden && !t.control && t.root && t.duration >= MIX_MIN_DURATION_SEC),
  { size: POOL_SIZE - fixed.length, random: seededRandom(2) },
);
const pool = [...fixed, ...sample];

fs.writeFileSync(POOL_FILE, JSON.stringify(pool, null, 1));
const byRoot = pool.reduce((acc, t) => ({ ...acc, [t.root]: (acc[t.root] || 0) + 1 }), {});
console.log(
  `pool: ${pool.length} songs (golden ${pool.filter((t) => t.golden).length}, controls ${controls.length}/${CONTROLS.length}), ` +
    `${Math.round(pool.reduce((s, t) => s + t.duration, 0) / 3600)} h of audio, by root ${JSON.stringify(byRoot)}`,
);
