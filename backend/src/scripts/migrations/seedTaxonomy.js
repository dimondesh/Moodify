#!/usr/bin/env node
/**
 * Writes the GenreNode and MoodContext collections from lib/recommendations/taxonomy.json.
 * Upserts by slug and deletes nothing; old Genre and Mood are not touched.
 *
 *   cd backend && node src/scripts/migrations/seedTaxonomy.js --dry-run
 */
import "dotenv/config";
import mongoose from "mongoose";
import { GenreNode } from "../../models/genreNode.model.js";
import { MoodContext } from "../../models/moodContext.model.js";
import { indexNodes, readTaxonomy } from "../../lib/recommendations/taxonomy.js";

const dryRun = process.argv.includes("--dry-run");
const taxonomy = readTaxonomy();
indexNodes(taxonomy.nodes);
if (taxonomy.status !== "approved") throw new Error("taxonomy.json is not approved");

const nodes = taxonomy.nodes.map((n) => ({
  slug: n.slug,
  parent: n.parent,
  level: n.level,
  localizedNames: n.localizedNames,
  scope: n.scope,
  audioPrompts: n.audioPrompts,
  minTracks: n.minTracks,
}));
const contexts = taxonomy.contexts.map((c, order) => ({
  slug: c.slug,
  order,
  localizedNames: c.localizedNames,
  axes: c.axes,
  filters: c.filters,
  audioPrompts: c.audioPrompts,
}));

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
for (const [Model, docs] of [[GenreNode, nodes], [MoodContext, contexts]]) {
  const existing = new Set((await Model.find().select("slug").lean()).map((d) => d.slug));
  const extra = [...existing].filter((slug) => !docs.some((d) => d.slug === slug));
  console.log(
    `${Model.modelName}: ${docs.length} in the file, ${existing.size} in the database, ` +
      `${docs.filter((d) => !existing.has(d.slug)).length} new` +
      (extra.length ? `, not in the file (kept): ${extra.join(", ")}` : ""),
  );
  console.log(`  e.g. ${docs.slice(0, 3).map((d) => `${d.slug} «${d.localizedNames.ru}»`).join(", ")}`);
  if (dryRun) continue;
  await Model.createIndexes();
  const result = await Model.bulkWrite(
    docs.map((doc) => ({
      updateOne: { filter: { slug: doc.slug }, update: { $set: doc }, upsert: true },
    })),
  );
  console.log(`  written: ${result.upsertedCount} added, ${result.modifiedCount} changed`);
}
await mongoose.disconnect();
if (dryRun) console.log("Dry run: nothing written.");
