#!/usr/bin/env node
/**
 * Maps every old Genre and Mood onto the v2 tree and writes docs/recs-eval/tag-mapping.csv,
 * the source assignGenreNodes.js reads. Reads the database, never writes to it.
 * Rules take the obvious names, two Gemini models the rest; where they differ the row is
 * confidence=low. An existing CSV is never overwritten: it may have hand fixes.
 *
 *   cd backend && node src/scripts/jobs/mapOldTags.js
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { SchemaType } from "@google/generative-ai";
import { Song } from "../../models/song.model.js";
import { Genre } from "../../models/genre.model.js";
import { Mood } from "../../models/mood.model.js";
import { CONTEXT_PREFIX, readTaxonomy, ruleTarget } from "../../lib/recommendations/taxonomy.js";
import { LABEL_MODELS, labelWithModels } from "../../lib/recommendations/geminiLabels.js";
import { toCsv, UNKNOWN } from "../../lib/recommendations/goldenSet.js";

const OUT_DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const CSV_FILE = new URL("tag-mapping.csv", OUT_DIR);
const CACHE_FILE = new URL("tag-mapping-cache.json", OUT_DIR);
const COLUMNS = ["kind", "name", "tracks", "target", "source", "confidence", "note", "id"];

if (fs.existsSync(CSV_FILE)) {
  console.error("docs/recs-eval/tag-mapping.csv already exists and may have hand fixes, not overwriting");
  process.exit(1);
}

const taxonomy = readTaxonomy();

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const tags = [];
for (const [kind, Model, field] of [["genre", Genre, "$genres"], ["mood", Mood, "$moods"]]) {
  const used = await Song.aggregate([{ $unwind: field }, { $group: { _id: field, n: { $sum: 1 } } }]);
  const tracks = new Map(used.map((u) => [String(u._id), u.n]));
  for (const { _id, name } of await Model.find().select("name").lean()) {
    const id = String(_id);
    tags.push({ key: `${kind}:${name}`, kind, name, id, tracks: tracks.get(id) || 0 });
  }
}
await mongoose.disconnect();

for (const tag of tags) tag.rule = ruleTarget(tag.kind, tag.name, taxonomy);
const open = tags.filter((t) => !t.rule);
console.log(`${tags.length} tags, ${tags.length - open.length} mapped by rules, ${open.length} to Gemini`);

const contextTargets = taxonomy.contexts.map((c) => CONTEXT_PREFIX + c.slug);
const targets = [...taxonomy.nodes.map((n) => n.slug), ...contextTargets, UNKNOWN];
const describe = [
  ...taxonomy.nodes.map((n) => `${n.slug}${n.parent ? ` (style of ${n.parent})` : " (root)"}: ${n.scope}`),
  ...taxonomy.contexts.map((c) => `${CONTEXT_PREFIX}${c.slug}: mood or activity "${c.localizedNames.en}"`),
].join("\n");

const answers = await labelWithModels({
  items: open,
  batchSize: 100,
  cacheFile: CACHE_FILE,
  fields: { target: { type: SchemaType.STRING, format: "enum", enum: targets } },
  promptFor: (batch) => `Map old free-text music tags onto a fixed tree. Answer with one target per tag.

${describe}

Rules:
- A tag of kind "genre" names a genre: give the node it belongs to. Use a style only if the whole tag fits inside it, otherwise its root. A scene or language ("French Rap", "J-Rock") goes to the genre's root.
- A tag of kind "mood" never gets a genre node: give a context only if it means nearly the same, otherwise "${UNKNOWN}".
- "${UNKNOWN}" is a good answer for anything that fits no target or is not a genre or mood.

Tags:
${batch.map((t, n) => JSON.stringify({ n, kind: t.kind, tag: t.name })).join("\n")}`,
});

const rows = tags.map((tag) => {
  const row = { kind: tag.kind, name: tag.name, tracks: tag.tracks, id: tag.id, note: "" };
  if (tag.rule) return { ...row, target: tag.rule, source: "rule", confidence: "high" };
  const [first, second] = LABEL_MODELS.map((model) => {
    const { target } = answers[model][tag.key];
    // A mood that got a genre node anyway is dropped.
    return tag.kind === "mood" && !target.startsWith(CONTEXT_PREFIX) ? UNKNOWN : target;
  });
  return {
    ...row,
    target: first,
    source: "llm",
    confidence: first === second ? "high" : "low",
    note: first === second ? "" : `${second}?`,
  };
});
rows.sort(
  (a, b) => (a.confidence === "low" ? 0 : 1) - (b.confidence === "low" ? 0 : 1) || b.tracks - a.tracks,
);
fs.writeFileSync(CSV_FILE, toCsv(COLUMNS, rows));

const count = (test) => rows.filter(test).length;
console.log(
  `tag-mapping.csv: ${rows.length} rows, disputed ${count((r) => r.confidence === "low")}, ` +
    `unknown genres ${count((r) => r.kind === "genre" && r.target === UNKNOWN)}, ` +
    `unknown moods ${count((r) => r.kind === "mood" && r.target === UNKNOWN)}`,
);
