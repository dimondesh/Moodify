#!/usr/bin/env node
/**
 * AutoMix analysis for songs that don't have it yet (analyzer POST /mix:
 * beat grid, phrases, sections, energy; stored in SongMix, read by the
 * mobile app from GET /api/songs/:id/mix).
 *
 * The analyzer gets the song's own .m4a (audioUrl), the file the apps play,
 * so the beat times match playback exactly (no mp3 transcode: its encoder
 * delay would shift every beat).
 *
 * Run (the analyzer must be up, ANALYSIS_SERVICE_URL or http://127.0.0.1:5001):
 *   cd backend && npm run backfill:song-mix -- --dry-run --limit=5
 *   cd backend && npm run backfill:song-mix -- --limit=100
 *   cd backend && npm run backfill:song-mix -- --ids=<id>,<id> --force
 *   cd backend && npm run backfill:song-mix -- --min-version=2 --concurrency=2
 *
 * --dry-run: analyse and print a summary per song, write nothing.
 * --limit=N: at most N songs.
 * --force: also re-analyse songs that already have a SongMix row.
 * --min-version=N: also re-analyse rows made by an older analysis (version
 *   below N, MIX_VERSION in analyzer/mix.py); rows are overwritten in place,
 *   so the app keeps the old analysis until the new one lands, and a stopped
 *   run picks up where it left off.
 * --ids=a,b: only these songs.
 * --concurrency=N: songs analysed in parallel (default 1; the analyzer is
 *   CPU-bound, ~10-30 s per song).
 */
import "dotenv/config";
import fs from "fs";
import path from "path";
import { pipeline } from "stream/promises";
import axios from "axios";
import FormData from "form-data";
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";
import { SongMix } from "../../models/songMix.model.js";
import "../../lib/integrations/modalAuth.js";

const TAG = "[backfill:song-mix]";
const ANALYSIS_SERVICE_URL =
  process.env.ANALYSIS_SERVICE_URL || "http://127.0.0.1:5001";

const arg = (name) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? null;
const dryRun = process.argv.includes("--dry-run");
const force = process.argv.includes("--force");
const limit = Number.parseInt(arg("limit") ?? "", 10) || null;
const concurrency = Math.max(1, Number.parseInt(arg("concurrency") ?? "1", 10) || 1);
const minVersion = Number.parseInt(arg("min-version") ?? "", 10) || null;
const ids = arg("ids")?.split(",").filter(Boolean) ?? null;

const tempDir = path.resolve(process.cwd(), "tmp");

async function analyse(song) {
  const file = path.join(tempDir, `mix-${song._id}.m4a`);
  try {
    const download = await axios.get(song.audioUrl, {
      responseType: "stream",
      timeout: 120000,
    });
    await pipeline(download.data, fs.createWriteStream(file));
    const form = new FormData();
    form.append("file", fs.createReadStream(file), {
      filename: `${song._id}.m4a`,
      contentType: "audio/mp4",
    });
    const { data } = await axios.post(`${ANALYSIS_SERVICE_URL}/mix`, form, {
      headers: form.getHeaders(),
      timeout: 600000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    return data.mix ?? null;
  } finally {
    await fs.promises.unlink(file).catch(() => {});
  }
}

const summary = (m) =>
  `${m.bpm} bpm (start ${m.startBpm}${m.startStable ? "" : "?"}, end ${m.endBpm}${m.endStable ? "" : "?"}), ` +
  `${m.downbeats.length} bars, ${m.phrases.length} phrases, ${m.sections.length} sections, ` +
  `intro→${m.introEnd}s, outro ${m.outroStart}s→${m.contentEnd}s${m.tempoStable ? "" : ", tempo unstable"}`;

async function main() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error("MONGO_URI or MONGODB_URI is required");
    process.exit(1);
  }
  await mongoose.connect(mongoUri);
  fs.mkdirSync(tempDir, { recursive: true });

  const query = { audioUrl: { $nin: [null, ""] } };
  if (ids) query._id = { $in: ids };
  if (!force) {
    const done = await SongMix.distinct(
      "song",
      minVersion ? { version: { $gte: minVersion } } : {},
    );
    query._id = { ...(query._id ?? {}), $nin: done };
  }
  let find = Song.find(query).select("_id title audioUrl duration").sort({ playCount: -1 }).lean();
  if (limit) find = find.limit(limit);
  const songs = await find;
  console.log(
    `${TAG} ${songs.length} song(s) to analyse` +
      `${dryRun ? " (dry-run: nothing is written)" : ""}${force ? " (--force)" : ""}`,
  );

  let saved = 0;
  let empty = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < songs.length) {
      const i = next++;
      const song = songs[i];
      const label = `${i + 1}/${songs.length} "${song.title}" (${song._id})`;
      const t0 = Date.now();
      try {
        const mix = await analyse(song);
        const secs = ((Date.now() - t0) / 1000).toFixed(1);
        if (!mix) {
          empty++;
          console.log(`[none] ${label}: too short or no beats (${secs}s)`);
          continue;
        }
        if (!dryRun) {
          await SongMix.updateOne(
            { song: song._id },
            { $set: { version: mix.version, mix } },
            { upsert: true },
          );
          saved++;
        }
        console.log(`[${dryRun ? "dry" : "ok"}] ${label}: ${summary(mix)} (${secs}s)`);
      } catch (err) {
        failed++;
        console.error(`[fail] ${label}: ${err.response?.data?.detail ?? err.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  console.log(`${TAG} done: saved ${saved}, no analysis ${empty}, failed ${failed}`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(TAG, err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
