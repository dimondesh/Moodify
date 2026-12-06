#!/usr/bin/env node
/**
 * Read-only backup of the songs collection before destructive media
 * migrations. Writes to logs/backup/:
 *   songs-<ts>.ejson   every song document as Extended JSON (restorable with
 *                      mongoimport --jsonArray or EJSON.parse + insertMany)
 *   song-urls-<ts>.tsv _id, title, audioUrl, hlsUrl, instrumentalUrl,
 *                      instrumentalAudioUrl
 * Nothing in Mongo or on the CDN is changed.
 *
 *   cd backend && npm run backup:songs
 */
import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import mongoose from "mongoose";

const { EJSON } = mongoose.mongo.BSON;
const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();

async function main() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGO_URI or MONGODB_URI is required");
    process.exit(1);
  }
  await mongoose.connect(uri);

  const docs = await mongoose.connection.db
    .collection("songs")
    .find({})
    .sort({ _id: 1 })
    .toArray();

  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.resolve("logs", "backup");
  await fs.mkdir(dir, { recursive: true });
  const ejsonFile = path.join(dir, `songs-${ts}.ejson`);
  const tsvFile = path.join(dir, `song-urls-${ts}.tsv`);

  await fs.writeFile(ejsonFile, EJSON.stringify(docs, { relaxed: false }));
  const header = "_id\ttitle\taudioUrl\thlsUrl\tinstrumentalUrl\tinstrumentalAudioUrl";
  const rows = docs.map((d) =>
    [
      d._id,
      d.title,
      d.audioUrl,
      d.hlsUrl,
      d.instrumentalUrl,
      d.instrumentalAudioUrl,
    ]
      .map(clean)
      .join("\t"),
  );
  await fs.writeFile(tsvFile, [header, ...rows].join("\n") + "\n");

  // Re-read to prove the dump parses and is complete.
  const parsed = EJSON.parse(await fs.readFile(ejsonFile, "utf8"));
  if (parsed.length !== docs.length) {
    throw new Error(`backup mismatch: wrote ${docs.length}, read ${parsed.length}`);
  }

  const withHls = docs.filter((d) => d.hlsUrl).length;
  const withAudio = docs.filter((d) => d.audioUrl).length;
  console.log(
    `[backup-songs] ${docs.length} songs (audioUrl: ${withAudio}, hlsUrl: ${withHls})\n` +
      `  ${ejsonFile}\n  ${tsvFile}`,
  );
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
