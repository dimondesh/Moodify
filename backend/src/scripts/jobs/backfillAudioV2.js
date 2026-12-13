#!/usr/bin/env node
/**
 * Audio features v2 for the whole catalog, in three steps. Resumable.
 *
 *   cd backend
 *   node src/scripts/jobs/backfillAudioV2.js --vectors   # Modal (paid) → docs/recs-eval/phase2/; database read-only
 *   (train the heads: embedding/train_heads.py)
 *   node src/scripts/jobs/backfillAudioV2.js --dry-run   # what would be written
 *   node src/scripts/jobs/backfillAudioV2.js --write     # upserts SongFeatures
 *
 * --limit=N caps the songs sent to Modal. Without the vectors file (a catalog that was
 * already backfilled) --write recomputes outdated heads from the stored vectors.
 */
import "dotenv/config";
import fs from "node:fs";
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";
import { SongFeatures } from "../../models/songFeatures.model.js";
import { extractAudioVector } from "../../lib/integrations/modalMuq.service.js";
import {
  featuresFromVector,
  loadHeads,
  upsertFeatures,
  VECTOR_VERSION,
} from "../../lib/recommendations/audioFeatures.service.js";

const DIR = new URL("../../../../docs/recs-eval/phase2/", import.meta.url);
const VECTORS = new URL("catalog-vectors.jsonl", DIR);
const CATALOG = new URL("catalog.json", DIR);
const CONCURRENCY = 8;
const BATCH = 500;

const { values: args } = parseArgs({
  options: {
    vectors: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    write: { type: "boolean", default: false },
    limit: { type: "string" },
  },
});
if ([args.vectors, args["dry-run"], args.write].filter(Boolean).length !== 1) {
  console.error("Usage: backfillAudioV2.js --vectors [--limit=N] | --dry-run | --write");
  process.exit(1);
}

const readVectors = () => {
  const vectors = new Map();
  if (!fs.existsSync(VECTORS)) return vectors;
  for (const line of fs.readFileSync(VECTORS, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const row = JSON.parse(line);
      vectors.set(row.id, row.emb);
    } catch {
      // A line cut off by an interrupted run: that song is computed again.
    }
  }
  return vectors;
};

await mongoose.connect(process.env.MONGO_URI, {
  autoIndex: false,
  autoCreate: false,
});

const songs = await Song.find()
  .select("title artist duration audioUrl genreNodes")
  .sort({ _id: 1 })
  .lean();

if (args.vectors) {
  await mongoose.disconnect();
  // What train_heads.py needs to know about every song.
  fs.writeFileSync(
    CATALOG,
    JSON.stringify(
      songs.map((s) => ({
        id: String(s._id),
        title: s.title,
        artistIds: s.artist.map(String),
        duration: s.duration,
        genreNodes: s.genreNodes ?? [],
      })),
    ),
  );
  const done = readVectors();
  const todo = songs.filter((s) => !done.has(String(s._id))).slice(0, Number(args.limit) || undefined);
  console.log(`${todo.length} songs to process, ${done.size} already done`);
  // Keep a cut-off last line from swallowing the next row.
  if (done.size) fs.appendFileSync(VECTORS, "\n");

  const started = Date.now();
  const failed = [];
  let next = 0;
  let ok = 0;
  const worker = async () => {
    while (next < todo.length) {
      const song = todo[next++];
      try {
        const emb = await extractAudioVector(song.audioUrl);
        fs.appendFileSync(VECTORS, `${JSON.stringify({ id: String(song._id), emb })}\n`);
        if (++ok % 250 === 0) console.log(`${ok}/${todo.length}`);
      } catch (error) {
        failed.push(`${song._id} ${error.message}`);
        // Wrong URL or secret: don't go through the whole catalog with it.
        if (!ok && failed.length >= CONCURRENCY) next = todo.length;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`done: ${ok} ok, ${failed.length} failed, ${Math.round((Date.now() - started) / 1000)} s`);
  if (failed.length) console.log(failed.slice(0, 10).join("\n"));
  process.exit(failed.length ? 1 : 0);
}

const heads = loadHeads();
const vectors = readVectors();
const stored = new Map(
  (await SongFeatures.find().select("song version headsVersion").lean()).map((f) => [String(f.song), f]),
);
const current = (id) => {
  const f = stored.get(id);
  return f?.version === VECTOR_VERSION && f?.headsVersion === heads.version;
};
const outdated = songs.map((s) => String(s._id)).filter((id) => !current(id));
// Vectors the file doesn't have but the database does: only the heads changed.
const fromDb = outdated.filter((id) => !vectors.has(id) && stored.get(id)?.version === VECTOR_VERSION);
for (let i = 0; i < fromDb.length; i += BATCH) {
  const rows = await SongFeatures.find({ song: { $in: fromDb.slice(i, i + BATCH) } })
    .select("song emb")
    .lean();
  for (const row of rows) vectors.set(String(row.song), row.emb);
}
const todo = outdated.filter((id) => vectors.has(id));
const computed = todo.map((id) => ({ id, features: featuresFromVector(vectors.get(id)) }));

const count = (items) => {
  const counts = {};
  for (const item of items) counts[item] = (counts[item] || 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
};
const share = (items) => (items.filter(Boolean).length / (items.length || 1)).toFixed(2);
const songById = new Map(songs.map((s) => [String(s._id), s]));
const tagged = computed.filter((c) => songById.get(c.id).genreNodes?.length);

console.log(
  `songs ${songs.length}, up to date ${songs.length - outdated.length}, to write ${todo.length}, ` +
    `without a vector ${outdated.length - todo.length} (heads v${heads.version})`,
);
if (computed.length) {
  console.log("top root:", JSON.stringify(count(computed.map((c) => c.features.roots[0].slug))));
  console.log(
    `agreement with the old tags' root: ${share(tagged.map((c) => c.features.roots[0].slug === songById.get(c.id).genreNodes.at(-1)))}`,
  );
  console.log(
    `root p > 0.8: ${share(computed.map((c) => c.features.roots[0].p > 0.8))}, ` +
      `< 0.4: ${share(computed.map((c) => c.features.roots[0].p < 0.4))}, ` +
      `speech > 0.5: ${computed.filter((c) => c.features.speech > 0.5).length}, ` +
      `instrumental > 0.5: ${computed.filter((c) => c.features.instrumental > 0.5).length}`,
  );
  for (const { id, features } of computed.filter((_, i) => i % Math.ceil(computed.length / 8) === 0)) {
    const { emb: _emb, nodes, roots: _roots, model: _model, version: _v, headsVersion: _h, axes, ...rest } = features;
    console.log(
      `- ${songById.get(id).title} [old: ${songById.get(id).genreNodes?.join(", ") || "—"}] → ` +
        `${nodes.slice(0, 3).map((n) => `${n.slug} ${n.p.toFixed(2)}`).join(", ")}; ` +
        `${Object.entries({ ...axes, ...rest }).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(" ")}`,
    );
  }
}

if (args.write) {
  await SongFeatures.createIndexes();
  for (let i = 0; i < computed.length; i += BATCH) {
    await SongFeatures.bulkWrite(
      computed.slice(i, i + BATCH).map((c) => upsertFeatures(c.id, c.features)),
    );
  }
  console.log(`written: ${computed.length}`);
}
await mongoose.disconnect();
