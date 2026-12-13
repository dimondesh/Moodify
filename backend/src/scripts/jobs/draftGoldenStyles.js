#!/usr/bin/env node
/**
 * Fills the empty `style` column of docs/recs-eval/golden.csv with draft labels for a person
 * to check, inside the root they already confirmed. Old tags are not shown to the models:
 * the baseline judges them against these labels. The CSV is copied to golden.before-style.csv
 * first, and a file that has any style is never touched. Rows the models disagree on go first.
 *
 *   cd backend && node src/scripts/jobs/draftGoldenStyles.js
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { SchemaType } from "@google/generative-ai";
import { Song } from "../../models/song.model.js";
import { LABEL_MODELS, labelWithModels } from "../../lib/recommendations/geminiLabels.js";
import { indexNodes, readTaxonomy } from "../../lib/recommendations/taxonomy.js";
import { NO_STYLE, parseCsv, toCsv, UNKNOWN } from "../../lib/recommendations/goldenSet.js";

const DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const CSV_FILE = new URL("golden.csv", DIR);
const BACKUP_FILE = new URL("golden.before-style.csv", DIR);
const CACHE_FILE = new URL("golden-style-cache.json", DIR);
const LYRICS_CHARS = 300;

const rows = parseCsv(fs.readFileSync(CSV_FILE, "utf8"));
if (rows.some((r) => r.style)) {
  console.error("golden.csv already has styles, not overwriting");
  process.exit(1);
}
const taxonomy = readTaxonomy();
const bySlug = indexNodes(taxonomy.nodes);
const stylesOf = (root) => taxonomy.nodes.filter((n) => n.parent === root);

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const lyrics = new Map(
  (await Song.find({ _id: { $in: rows.map((r) => r.id) } }).select("lyrics").lean()).map((s) => [
    String(s._id),
    (s.lyrics || "").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim(),
  ]),
);
await mongoose.disconnect();

const items = rows
  .filter((r) => stylesOf(r.root).length)
  .map((r) => ({ key: r.id, row: r }));

const styles = taxonomy.nodes.filter((n) => n.parent);
const answers = await labelWithModels({
  items,
  batchSize: 25,
  cacheFile: CACHE_FILE,
  fields: {
    style: { type: SchemaType.STRING, format: "enum", enum: [...styles.map((s) => s.slug), NO_STYLE, UNKNOWN] },
    sure: { type: SchemaType.BOOLEAN },
  },
  promptFor: (batch) => `Pick the style of music tracks. You can't hear them: use what you know about the artist, the album and the track. The root genre of every track is already checked; answer only with a style of that root.

Styles:
${styles.map((s) => `${s.slug} (of ${s.parent}): ${s.scope}`).join("\n")}

- Judge THIS recording, not the artist's usual style.
- "${NO_STYLE}": you know the track and none of the styles of its root fits it.
- "${UNKNOWN}" is a good answer. Never guess a style from how a name or a title sounds.
- sure: false if you don't really know this artist or hesitate between answers.

Tracks:
${batch.map(({ row }, n) => JSON.stringify({ n, root: row.root, artist: row.artist, album: row.album, title: row.title, seconds: Number(row.duration), lyricsStart: lyrics.get(row.id)?.slice(0, LYRICS_CHARS) || null })).join("\n")}`,
});

const inRoot = (slug, root) =>
  slug === NO_STYLE || slug === UNKNOWN || bySlug.get(slug)?.parent === root ? slug : UNKNOWN;

const labelled = rows.map((row) => {
  if (!stylesOf(row.root).length) return { ...row, style: "", styleCheck: "", styleNote: "" };
  const [first, second] = LABEL_MODELS.map((model) => {
    const { style, sure } = answers[model][row.id];
    return { style: inRoot(style, row.root), sure };
  });
  const differ = first.style !== second.style;
  const sure = !differ && first.sure && second.sure && first.style !== UNKNOWN;
  return {
    ...row,
    style: first.style,
    styleCheck: sure ? "" : "check",
    styleNote: differ ? `${second.style}?` : sure ? "" : "model not sure",
  };
});
const urgency = (r) => (r.styleCheck ? (r.styleNote.endsWith("?") ? 0 : 1) : 2);
labelled.sort((a, b) => urgency(a) - urgency(b) || a.root.localeCompare(b.root) || a.artist.localeCompare(b.artist));

const columns = Object.keys(rows[0]).filter((c) => c !== "styleCheck" && c !== "styleNote");
columns.splice(columns.indexOf("style") + 1, 0, "styleCheck", "styleNote");
fs.copyFileSync(CSV_FILE, BACKUP_FILE);
fs.writeFileSync(CSV_FILE, toCsv(columns, labelled));

const count = (test) => labelled.filter(test).length;
console.log(
  `golden.csv: style drafted for ${items.length} of ${rows.length} songs, ${count((r) => r.styleCheck)} need a check ` +
    `(models differ: ${count((r) => r.styleNote.endsWith("?"))}), no style: ${count((r) => r.style === NO_STYLE)}, ` +
    `unknown: ${count((r) => r.style === UNKNOWN)}`,
);
