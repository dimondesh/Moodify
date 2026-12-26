/**
 * Drops the old Playlist.songs (ids): playlists keep their songs in `tracks` now.
 * Skips a playlist without `tracks`. After it, a release that reads `songs` can't be rolled back to.
 *
 * npm run migrate:drop-playlist-songs               counts only, writes nothing
 * npm run migrate:drop-playlist-songs -- --apply    saves the old lists to a file, then drops them
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");

await mongoose.connect(process.env.MONGO_URI, {
  autoIndex: false,
  autoCreate: false,
});
const playlists = mongoose.connection.db.collection("playlists");

const old = await playlists
  .find({ songs: { $exists: true } })
  .project({ title: 1, type: 1, songs: 1, tracks: 1, updatedAt: 1 })
  .toArray();
const ready = old.filter((p) => Array.isArray(p.tracks));
console.log(
  `${await playlists.countDocuments()} playlists, ${old.length} with songs, ${old.length - ready.length} of them without tracks (skipped)`,
);
for (const p of ready) {
  const now = new Set(p.tracks.map((t) => String(t.song)));
  const missing = p.songs.filter((id) => !now.has(String(id))).length;
  if (missing && p.type === "USER_CREATED") {
    console.log(`  ${p._id} updated ${p.updatedAt?.toISOString()}: ${missing} songs are not in tracks`);
  }
}

if (apply && ready.length) {
  const file = path.join(homedir(), `moodify-playlist-songs-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(ready.map(({ _id, title, songs }) => ({ _id, title, songs }))));
  const { modifiedCount } = await playlists.updateMany(
    { _id: { $in: ready.map((p) => p._id) }, tracks: { $type: "array" } },
    { $unset: { songs: "" } },
  );
  console.log(`Dropped songs of ${modifiedCount}. Backup: ${file}`);
} else if (!apply) {
  console.log("Dry run, nothing written. Add --apply to write.");
}
await mongoose.disconnect();
