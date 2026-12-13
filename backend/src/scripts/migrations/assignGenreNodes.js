#!/usr/bin/env node
/**
 * Stores the old tag → tree mapping from docs/recs-eval/tag-mapping.csv on Genre and Mood
 * and sets Song.genreNodes from it, as a stand-in until phase 3 retags the catalog.
 * Adds new fields only; `genres` and `moods` stay as they are. Songs that already have
 * genreNodes are left alone (phase 3 writes better ones); --overwrite redoes them after a
 * fix in the CSV.
 *
 *   cd backend && node src/scripts/migrations/assignGenreNodes.js --dry-run
 */
import "dotenv/config";
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";
import { Genre } from "../../models/genre.model.js";
import { Mood } from "../../models/mood.model.js";
import "../../models/artist.model.js";
import { indexNodes, readTaxonomy, songGenreNodes } from "../../lib/recommendations/taxonomy.js";
import { readTagMapping } from "../../lib/recommendations/tagMapping.js";

const BATCH = 1000;
const EXAMPLES = 8;
const dryRun = process.argv.includes("--dry-run");
const overwrite = process.argv.includes("--overwrite");
const taxonomy = readTaxonomy();
const bySlug = indexNodes(taxonomy.nodes);
const mapping = readTagMapping(taxonomy);

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });

const songs = await Song.find()
  .select("title artist genres genreNodes")
  .populate("artist", "name")
  .populate("genres", "name")
  .lean();
const assigned = songs.map((song) => ({
  song,
  nodes: songGenreNodes(song.genres.map((g) => g.name), mapping.genreTargets, bySlug),
}));
const differing = assigned.filter(
  ({ song, nodes }) => nodes.join() !== (song.genreNodes ?? []).join(),
);
const changed = differing.filter(({ song }) => overwrite || !song.genreNodes);

const counts = new Map();
for (const { nodes } of assigned) {
  const [primary = "(none)"] = nodes;
  counts.set(primary, (counts.get(primary) || 0) + 1);
}
console.log(`Songs: ${songs.length}, to change: ${changed.length}`);
if (differing.length > changed.length) {
  console.log(`Kept as they are (already have other nodes, --overwrite to redo): ${differing.length - changed.length}`);
}
console.log(`Without a node: ${counts.get("(none)") || 0}, with a style: ${assigned.filter((a) => a.nodes.length > 1).length}`);
console.log(
  [...counts].sort((a, b) => b[1] - a[1]).map(([slug, n]) => `${slug} ${n}`).join(", "),
);
const step = Math.max(1, Math.floor(changed.length / EXAMPLES));
for (const { song, nodes } of changed.filter((_, i) => i % step === 0).slice(0, EXAMPLES)) {
  console.log(
    `  ${song.artist.map((a) => a.name).join(", ")} — ${song.title}: ` +
      `[${song.genres.map((g) => g.name).join(", ")}] → [${nodes.join(", ")}]`,
  );
}

for (const [kind, Model] of [["genre", Genre], ["mood", Mood]]) {
  const rows = mapping.rows.filter((r) => r.kind === kind);
  console.log(`${Model.modelName}: ${rows.filter((r) => r.node || r.context).length} of ${rows.length} tags have a target`);
  if (dryRun || !rows.length) continue;
  const result = await Model.bulkWrite(
    rows.map((r) => ({
      updateOne: {
        filter: { _id: r.id },
        // A target taken away by a hand fix has to go from the database too.
        update: {
          ...((r.node || r.context) && {
            $set: r.node ? { taxonomyNode: r.node } : { taxonomyContext: r.context },
          }),
          $unset: {
            ...(!r.node && { taxonomyNode: 1 }),
            ...(!r.context && { taxonomyContext: 1 }),
          },
        },
      },
    })),
  );
  console.log(`  written: ${result.modifiedCount}`);
}

if (!dryRun) {
  let written = 0;
  for (let i = 0; i < changed.length; i += BATCH) {
    const result = await Song.bulkWrite(
      changed.slice(i, i + BATCH).map(({ song, nodes }) => ({
        updateOne: { filter: { _id: song._id }, update: { $set: { genreNodes: nodes } } },
      })),
      { timestamps: false },
    );
    written += result.modifiedCount;
  }
  console.log(`Song.genreNodes written: ${written}`);
}
await mongoose.disconnect();
if (dryRun) console.log("Dry run: nothing written.");
