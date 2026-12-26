#!/usr/bin/env node
/**
 * Read-only: saves the current GENRE_MIX / MOOD_MIX / PERSONAL_MIX contents to JSON
 * (docs/ is gitignored), so mixes can be compared before and after a change.
 *
 *   cd backend && node src/scripts/jobs/snapshotMixes.js ../docs/recs-eval/<name>.json
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { Playlist } from "../../models/playlist.model.js";
import { Song } from "../../models/song.model.js";
import { trackSongIds } from "../../lib/playlists/playlistTracks.js";
import "../../models/artist.model.js";
import "../../models/genre.model.js";
import "../../models/mood.model.js";

const MIX_TYPES = ["GENRE_MIX", "MOOD_MIX", "PERSONAL_MIX"];

const outFile = process.argv[2];
if (!outFile) {
  console.error("Usage: node src/scripts/jobs/snapshotMixes.js <out.json>");
  process.exit(1);
}
if (fs.existsSync(outFile)) {
  console.error(`${outFile} already exists, not overwriting`);
  process.exit(1);
}

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });

const mixes = (await Playlist.find({ type: { $in: MIX_TYPES } })
  .select("type title sourceName sourceId madeFor lastGeneratedAt tracks")
  .lean()
).map(({ tracks, ...mix }) => ({ ...mix, songs: trackSongIds({ tracks }) }));

const songs = await Song.find({ _id: { $in: mixes.flatMap((m) => m.songs) } })
  .select("title artist duration genres moods")
  .populate("artist", "name")
  .populate("genres", "name")
  .populate("moods", "name")
  .lean();

const names = (docs) => (docs || []).map((d) => d.name);
const songTable = Object.fromEntries(
  songs.map((s) => [
    s._id,
    {
      title: s.title,
      artists: names(s.artist),
      duration: s.duration,
      genres: names(s.genres),
      moods: names(s.moods),
    },
  ]),
);

fs.writeFileSync(
  outFile,
  JSON.stringify({ takenAt: new Date(), mixes, songs: songTable }, null, 1),
);

const counts = MIX_TYPES.map((t) => `${t} ${mixes.filter((m) => m.type === t).length}`);
console.log(`${outFile}: ${counts.join(", ")}; ${songs.length} unique songs`);
await mongoose.disconnect();
