#!/usr/bin/env node
/**
 * Delete generated instrumental stems (.m4a) from Bunny and clear
 * Song.instrumentalAudioUrl.
 *
 *   cd backend && node src/scripts/jobs/cleanupInstrumentals.js --dry-run
 *   cd backend && node src/scripts/jobs/cleanupInstrumentals.js
 */
import "dotenv/config";
import mongoose from "mongoose";
import {
  deleteFromBunny,
  getPathFromUrl,
} from "../../lib/media/bunny.service.js";

const dryRun = process.argv.includes("--dry-run");
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI;

if (!MONGO_URI) {
  console.error("MONGO_URI is not set");
  process.exit(1);
}

async function deleteInstrumentalFile(url) {
  const remotePath = getPathFromUrl(url);
  if (!remotePath) {
    console.warn(`[cleanup] skip non-bunny url: ${url}`);
    return;
  }
  if (dryRun) {
    console.log(`[dry-run] would delete ${remotePath}`);
    return;
  }
  await deleteFromBunny(remotePath);
}

async function main() {
  await mongoose.connect(MONGO_URI);
  const col = mongoose.connection.db.collection("songs");

  const songs = await col
    .find(
      { instrumentalAudioUrl: { $type: "string", $ne: "" } },
      { projection: { title: 1, instrumentalAudioUrl: 1 } },
    )
    .toArray();

  console.log(`Found ${songs.length} song(s) with an instrumental`);

  let ok = 0;
  for (const song of songs) {
    try {
      console.log(`- ${song.title} (${song._id})`);
      await deleteInstrumentalFile(song.instrumentalAudioUrl);
      if (!dryRun) {
        await col.updateOne(
          { _id: song._id },
          { $unset: { instrumentalAudioUrl: "" } },
        );
      }
      ok += 1;
    } catch (err) {
      console.error(`  failed: ${err.message}`);
    }
  }

  console.log(
    dryRun
      ? `Dry run done (${ok}/${songs.length})`
      : `Cleared ${ok}/${songs.length} instrumentals`,
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
