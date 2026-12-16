#!/usr/bin/env node
/**
 * Deletes the mixes built on the old Genre / Mood tags: global GENRE_MIX / MOOD_MIX once the
 * v2 ones exist, and personal mixes without a taste cluster. Playlists somebody saved are kept.
 * Dry run unless --write; --write saves what it deletes to docs/recs-eval first.
 *
 *   cd backend && node src/scripts/jobs/cleanupOldMixes.js [--write]
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { Playlist } from "../../models/playlist.model.js";
import { SavedPlaylist } from "../../models/savedPlaylist.model.js";
import { GenreNode } from "../../models/genreNode.model.js";
import { MoodContext } from "../../models/moodContext.model.js";

const write = process.argv.includes("--write");
await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });

const v2Ids = [
  ...(await GenreNode.find().distinct("_id")),
  ...(await MoodContext.find().distinct("_id")),
];
const global = { owner: null, madeFor: null, type: { $in: ["GENRE_MIX", "MOOD_MIX"] } };
const [fresh, old] = await Promise.all([
  Playlist.countDocuments({ ...global, sourceId: { $in: v2Ids } }),
  Playlist.find({
    $or: [
      { ...global, sourceId: { $nin: v2Ids } },
      { type: "PERSONAL_MIX", sourceKey: null },
    ],
  }).lean(),
]);
const saved = new Set(
  (await SavedPlaylist.find({ playlist: { $in: old.map((p) => p._id) } }).distinct("playlist")).map(String),
);
const doomed = old.filter((p) => !saved.has(String(p._id)));
const byType = (list) => ["GENRE_MIX", "MOOD_MIX", "PERSONAL_MIX"].map((t) => `${t} ${list.filter((p) => p.type === t).length}`).join(", ");

console.log(`v2 mixes present: ${fresh}`);
console.log(`old mixes: ${old.length} (${byType(old)})`);
console.log(`saved by someone, kept: ${old.length - doomed.length}: ${old.filter((p) => saved.has(String(p._id))).map((p) => p.title).join("; ")}`);
console.log(`to delete: ${doomed.length} (${byType(doomed)}), e.g. ${doomed.slice(0, 5).map((p) => p.title).join("; ")}`);

if (!write) console.log("Dry run: nothing deleted. --write deletes.");
else if (!fresh) console.log("No v2 mixes yet: hubs and the home feed would be left empty. Nothing deleted.");
else {
  const backup = new URL("../../../../docs/recs-eval/deleted-mixes.json", import.meta.url);
  fs.writeFileSync(backup, JSON.stringify(doomed), { flag: "wx" });
  const { deletedCount } = await Playlist.deleteMany({ _id: { $in: doomed.map((p) => p._id) } });
  console.log(`deleted: ${deletedCount}`);
}
await mongoose.disconnect();
