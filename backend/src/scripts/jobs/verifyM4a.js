#!/usr/bin/env node
/**
 * Read-only check of the m4a migration (docs/web-m4a-spike.md): which songs
 * still have no audioUrl, and whether every audioUrl actually answers on the
 * CDN. Writes nothing to Mongo or the CDN.
 *
 *   cd backend && npm run verify:m4a
 *   cd backend && npm run verify:m4a -- --no-cdn          # counts only
 *   cd backend && npm run verify:m4a -- --out=logs/m4a-missing.txt # list songs without m4a
 */
import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import axios from "axios";
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";

const argv = process.argv.slice(2);
const noCdn = argv.includes("--no-cdn");
const outFile = argv.find((a) => a.startsWith("--out="))?.slice(6) || null;
const CONCURRENCY = 8;

/** 1-byte Range GET: proves the object exists and serves Range (206). */
async function probe(url) {
  try {
    const res = await axios.get(url, {
      headers: { Range: "bytes=0-1" },
      responseType: "arraybuffer",
      timeout: 15000,
      validateStatus: () => true,
    });
    const total = Number(
      String(res.headers["content-range"] || "").split("/")[1] || 0,
    );
    if (res.status !== 206) return `HTTP ${res.status}`;
    if (!total) return "no size in Content-Range";
    return null;
  } catch (err) {
    return err.code || err.message;
  }
}

async function main() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGO_URI or MONGODB_URI is required");
    process.exit(1);
  }
  await mongoose.connect(uri);

  const withAudio = { hlsUrl: { $type: "string", $ne: "" } };
  const total = await Song.countDocuments(withAudio);
  const missing = await Song.find({
    ...withAudio,
    audioUrl: { $in: [null, ""] },
  })
    .select("_id title")
    .sort({ _id: 1 })
    .lean();
  const migrated = await Song.find({
    ...withAudio,
    audioUrl: { $type: "string", $ne: "" },
  })
    .select("_id title audioUrl")
    .lean();

  console.log(
    `[verify-m4a] songs with audio: ${total}; with m4a: ${migrated.length}; without m4a: ${missing.length}`,
  );
  for (const s of missing.slice(0, 20)) console.log(`  missing: "${s.title}" (${s._id})`);
  if (missing.length > 20) console.log(`  … and ${missing.length - 20} more`);
  if (outFile) {
    await fs.mkdir(path.dirname(path.resolve(outFile)), { recursive: true });
    await fs.writeFile(
      outFile,
      missing.map((s) => `${s._id}\t${s.title}`).join("\n") + "\n",
    );
    console.log(`  list written to ${outFile} (ids usable with --ids=)`);
  }

  let broken = 0;
  if (!noCdn && migrated.length) {
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < migrated.length) {
        const s = migrated[next++];
        const problem = await probe(s.audioUrl);
        if (problem) {
          broken++;
          console.log(`  broken: "${s.title}" (${s._id}) ${problem} ${s.audioUrl}`);
        }
        if (++done % 500 === 0) console.log(`  checked ${done}/${migrated.length}`);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    console.log(`[verify-m4a] CDN: ${migrated.length - broken} ok, ${broken} broken`);
  }

  await mongoose.disconnect();
  process.exit(missing.length || broken ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
