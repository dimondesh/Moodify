#!/usr/bin/env node
/**
 * m4a migration (docs/web-m4a-spike.md): give every song a single +faststart
 * AAC .m4a next to HLS and set Song.audioUrl. HLS is left untouched.
 *
 * Source: the track is downloaded again with deemix (Deezer search by
 * "artist title" plus a search with the album, duration ±2s; a hit from the
 * same album, any edition, is preferred, as in album ingest) and encoded once to
 * m4a. Bitrate of the download is DEEMIX_BITRATE (default 128); quality only
 * improves over the current HLS with 320 or flac. If deemix finds nothing,
 * the existing HLS is repacked without re-encoding (disable: --no-remux-fallback).
 *
 * Instrumentals are not migrated: they are cleared after the migration and
 * regenerated (cleanup:instrumentals).
 *
 * Mutates the real catalog (CDN + Mongo). Read before running; always start
 * with --dry-run.
 *
 *   cd backend && npm run migrate:backfill-m4a -- --dry-run --limit 20
 *   cd backend && npm run migrate:backfill-m4a -- --ids=<id> --no-upload   # local check only
 *   cd backend && DEEMIX_BITRATE=320 npm run migrate:backfill-m4a -- --limit 5
 *
 * Flags:
 *   --dry-run            list what would be done; no download, no CDN, no Mongo writes
 *   --limit N            at most N songs (also --limit=N)
 *   --ids=a,b            only these song ids
 *   --no-upload          download + encode + checks, keep the file locally;
 *                        no CDN, no Mongo writes
 *   --no-db              upload to CDN but don't write Mongo
 *   --no-remux-fallback  fail the song instead of repacking HLS when deemix misses
 *   --max-drift S        max |m4a duration − Song.duration| in seconds (default 0.5);
 *                        larger means another version or shifted lyrics/beats
 *   --aac-bitrate B      AAC bitrate of the encode (default 192k)
 *   --concurrency N      parallel songs (default 1: deemix + Deezer API)
 *   --report=FILE        where to write the report (default
 *                        backend/logs/backfill-m4a-report-<date>.tsv)
 *
 * Report: one tab-separated line per song that was NOT taken from deemix:
 *   remux  <id>  <title>  <why deemix missed>   (m4a repacked from current HLS)
 *   fail   <id>  <title>  <error>               (no m4a written)
 * Ids from it work with --ids=. Not written in --dry-run.
 *
 * The m4a reuses the HLS id: songs/hls/<id>/master.m3u8 → songs/audio/<id>.m4a.
 */
import "dotenv/config";
import path from "path";
import fs from "fs/promises";
import * as mm from "music-metadata";
import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import { Song } from "../../models/song.model.js";
import "../../models/artist.model.js";
import "../../models/album.model.js";
import { putFileToBunny } from "../../lib/media/bunny.service.js";
import {
  encodeToM4a,
  remuxHlsToM4a,
  DEFAULT_AAC_BITRATE,
} from "../../lib/media/ffmpeg.service.js";
import {
  downloadTrackWithDeemix,
  DEEMIX_NO_MATCH,
  DEEMIX_NO_FILE,
  DEEMIX_ARL_INVALID,
  killDeemixJob,
  cleanupDeemixJob,
} from "../../lib/integrations/deemixDownload.service.js";
import {
  m4aRemotePathForHlsUrl,
  bunnyUrlForPath,
} from "../../lib/media/songUpload.service.js";

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const valueOf = (name) => {
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--")
    ? argv[i + 1]
    : null;
};

const dryRun = has("--dry-run");
const noUpload = has("--no-upload");
const noDb = has("--no-db") || noUpload;
const remuxFallback = !has("--no-remux-fallback");
const limit = Number.parseInt(valueOf("--limit") ?? "", 10) || null;
const concurrency = Math.max(
  1,
  Number.parseInt(valueOf("--concurrency") ?? "", 10) || 1,
);
const maxDrift = Number.parseFloat(valueOf("--max-drift") ?? "") || 0.5;
const aacBitrate = valueOf("--aac-bitrate") || DEFAULT_AAC_BITRATE;
const ids = (valueOf("--ids") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const TEMP_ROOT = path.join(process.cwd(), "temp_hls", "backfill-m4a");
const reportFile = dryRun
  ? null
  : path.resolve(
      valueOf("--report") ||
        path.join(
          "logs",
          `backfill-m4a-report-${new Date().toISOString().replace(/[:.]/g, "-")}.tsv`,
        ),
    );
const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
/** Append one line to the report (remux / fail). Never breaks the run. */
async function report(kind, song, reason) {
  if (!reportFile) return;
  await fs.mkdir(path.dirname(reportFile), { recursive: true }).catch(() => {});
  await fs
    .appendFile(
      reportFile,
      `${kind}\t${song._id}\t${clean(song.title)}\t${clean(reason)}\n`,
    )
    .catch((err) => console.warn(`[report] write failed: ${err.message}`));
}
const KEEP_DIR = path.join(process.cwd(), "temp_hls", "backfill-m4a-check");

const artistNameOf = (song) =>
  Array.isArray(song.artist)
    ? song.artist
        .map((a) => a?.name)
        .filter(Boolean)
        .join(" ")
    : "";

async function checkedDuration(file, expected, label) {
  const { format } = await mm.parseFile(file, { duration: true });
  const got = format.duration ?? 0;
  if (expected > 0 && Math.abs(got - expected) > maxDrift) {
    throw new Error(
      `${label}: m4a ${got.toFixed(2)}s vs stored ${expected}s (> ±${maxDrift}s)`,
    );
  }
  return got;
}

// Retries of a deemix failure that is not "Deezer has no such track"
// (network, Deezer quota, deemix crash, ARL check timeout).
const RETRY_DELAYS_MS = [15_000, 60_000, 180_000];
// This many songs in a row failing for a systemic reason stop the run, so an
// outage never turns the rest of the catalog into failures.
const MAX_SYSTEMIC_IN_ROW = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A hung deemix is killed after this and the attempt counts as a failure.
const DEEMIX_TIMEOUT_MS = 10 * 60_000;
/** Stops the whole run (bad ARL, repeated systemic failures). */
class AbortRun extends Error {}

const MAX_RETRY_AFTER_MS = 15 * 60_000;
/** Retry-After of an HTTP 429/503 (seconds or a date), in ms; 0 if none. */
function retryAfterMs(err) {
  const v = err?.response?.headers?.["retry-after"];
  if (v == null) return 0;
  const sec = Number(v);
  const ms = Number.isFinite(sec) ? sec * 1000 : Date.parse(v) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : 0;
}
/** Our backoff, or longer if the server asked for it (429 Retry-After). */
const waitFor = (err, attempt) =>
  Math.max(RETRY_DELAYS_MS[attempt], retryAfterMs(err));
/** HTTP status of an axios error, or a 3-digit status ffmpeg reported. */
function httpStatusOf(err) {
  if (err?.response?.status) return err.response.status;
  const m = /(?:HTTP error|Server returned)\s+(\d{3}|4XX|5XX)/i.exec(
    String(err?.message || ""),
  );
  if (!m) return null;
  return /^\d{3}$/.test(m[1]) ? Number(m[1]) : m[1].toUpperCase();
}
/**
 * Worth retrying: no response at all, 429, or a server error. ffmpeg has no
 * code for 429: it reports any 4xx other than 400/401/403/404 as "4XX".
 */
function isRetryableHttp(err) {
  const st = httpStatusOf(err);
  if (st === null) return !err?.response; // network error / timeout
  return (
    st === 429 || st === "4XX" || st === "5XX" || (typeof st === "number" && st >= 500)
  );
}

/** Runs fn with RETRY_DELAYS_MS backoff while isRetryable(err) holds. */
async function withRetry(what, label, fn, isRetryable) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= RETRY_DELAYS_MS.length || !isRetryable(err)) throw err;
      const wait = waitFor(err, attempt);
      console.warn(
        `[retry ${attempt + 1}/${RETRY_DELAYS_MS.length}] ${what} ${label}: ${err.message}; again in ${Math.round(wait / 1000)}s`,
      );
      await sleep(wait);
    }
  }
}
// deemix writing nothing for several songs in a row looks like the account
// (lost rights, region), not the tracks: stop rather than remux them all.
let noFileInRow = 0;

/**
 * fromDeemix with retries. Resolves with the result, or with
 * { miss: reason } when Deezer has no matching track (→ remux / report).
 * Any other failure after the retries is thrown (systemic).
 */
async function fromDeemixRetrying(song, out, label) {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await fromDeemix(song, out);
      noFileInRow = 0;
      return result;
    } catch (err) {
      await fs.rm(out, { force: true }).catch(() => {});
      if (err.code === DEEMIX_ARL_INVALID || err.name === "DeemixBinaryMissingError") {
        throw new AbortRun(err.message);
      }
      if (err.code === DEEMIX_NO_MATCH) return { miss: err.message };
      if (attempt >= RETRY_DELAYS_MS.length) {
        // deemix keeps writing nothing: the track isn't downloadable on Deezer.
        if (err.code === DEEMIX_NO_FILE) {
          if (++noFileInRow >= MAX_SYSTEMIC_IN_ROW) {
            throw new AbortRun(
              `deemix wrote no file for ${noFileInRow} songs in a row (check DEEZER_ARL / account): ${err.message}`,
            );
          }
          return { miss: err.message };
        }
        err.systemic = true;
        throw err;
      }
      const wait = waitFor(err, attempt);
      console.warn(
        `[retry ${attempt + 1}/${RETRY_DELAYS_MS.length}] deemix ${label}: ${err.message}; again in ${Math.round(wait / 1000)}s`,
      );
      await sleep(wait);
    }
  }
}

/** deemix download → one AAC encode. Throws when Deezer has no matching version. */
async function fromDeemix(song, out) {
  const jobId = `m4a-${song._id}`;
  const watchdog = setTimeout(() => {
    console.warn(`[timeout] deemix ran over ${DEEMIX_TIMEOUT_MS / 60_000} min, killing`);
    killDeemixJob(jobId);
  }, DEEMIX_TIMEOUT_MS);
  const { audioPath, jobRoot } = await downloadTrackWithDeemix({
    title: song.title,
    artistName: artistNameOf(song),
    jobId,
    expectedDuration: song.duration,
    // Prefer the hit from the same album (any edition), like album ingest.
    albumTitle: song.albumId?.title || undefined,
    // No exact title on Deezer → repack HLS (or fail), never a guessed track.
    requireTitleMatch: true,
  }).finally(() => clearTimeout(watchdog));
  try {
    await encodeToM4a(audioPath, out, { bitrate: aacBitrate });
    return {
      source: `deemix (${path.extname(audioPath).slice(1)}, ${
        process.env.DEEMIX_BITRATE || "128"
      })`,
      // Deezer's version differs from ours by more than --max-drift: a miss.
      duration: await checkedDuration(out, song.duration, "deemix").catch(
        (err) => {
          throw Object.assign(err, { code: DEEMIX_NO_MATCH });
        },
      ),
    };
  } finally {
    await cleanupDeemixJob(jobRoot).catch(() => {});
  }
}

/** Existing HLS repacked without re-encoding (exact same audio as now). */
async function fromHls(song, out) {
  // ffmpeg reports a CDN 429/5xx in its message; timeouts have no status.
  await withRetry("remux", `"${song.title}" (${song._id})`, async () => {
    await fs.rm(out, { force: true }).catch(() => {});
    await remuxHlsToM4a(song.hlsUrl, out);
  }, isRetryableHttp);
  return {
    source: "remux HLS",
    duration: await checkedDuration(out, song.duration, "remux"),
  };
}

async function processSong(song) {
  const label = `"${song.title}" (${song._id})`;
  const remotePath = m4aRemotePathForHlsUrl(song.hlsUrl);
  if (!remotePath) throw new Error(`not a Bunny songs/hls URL: ${song.hlsUrl}`);
  const url = bunnyUrlForPath(remotePath);

  if (dryRun) {
    console.log(`[dry-run] ${label} → ${remotePath}`);
    return "planned";
  }

  const out = path.join(TEMP_ROOT, `${uuidv4()}.m4a`);
  try {
    let result;
    let remuxReason = null;
    // Written for every song whose m4a ended up NOT from deemix.
    const done = async () => {
      if (remuxReason === null) return "ok";
      await report("remux", song, remuxReason);
      return "remux";
    };
    result = await fromDeemixRetrying(song, out, label);
    if (result.miss) {
      if (!remuxFallback) throw new Error(result.miss);
      console.warn(`[deemix miss] ${label}: ${result.miss}; repacking HLS`);
      remuxReason = result.miss;
      result = await fromHls(song, out);
    }
    const { size } = await fs.stat(out);
    const note = `${result.source}, ${(size / 1024).toFixed(0)} KiB, ${result.duration.toFixed(2)}s (stored ${song.duration}s)`;

    if (noUpload) {
      await fs.mkdir(KEEP_DIR, { recursive: true });
      const kept = path.join(KEEP_DIR, `${song._id}.m4a`);
      await fs.rename(out, kept);
      console.log(`[no-upload] ${label}: ${note}\n    ${kept}`);
      return done();
    }

    // Upload/DB errors are systemic too (CDN or Mongo down).
    await withRetry(
      "upload",
      label,
      () => putFileToBunny(out, remotePath, "audio/mp4"),
      isRetryableHttp,
    ).catch((err) => {
      throw Object.assign(err, { systemic: true });
    });
    if (noDb) {
      console.log(`[no-db] ${label}: ${note}\n    audioUrl=${url}`);
      return done();
    }

    // Only if still empty and the HLS didn't change meanwhile.
    const res = await Song.updateOne(
      { _id: song._id, hlsUrl: song.hlsUrl, audioUrl: { $in: [null, ""] } },
      { $set: { audioUrl: url } },
    ).catch((err) => {
      throw Object.assign(err, { systemic: true });
    });
    if (res.modifiedCount !== 1) {
      console.warn(`[skip] ${label}: changed during backfill, not updated`);
      return "skipped";
    }
    console.log(`[ok] ${label}: ${note}`);
    return done();
  } finally {
    await fs.rm(out, { force: true }).catch(() => {});
  }
}

async function main() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGO_URI or MONGODB_URI is required");
    process.exit(1);
  }
  if (!process.env.BUNNY_PULL_ZONE_HOSTNAME) {
    console.error("BUNNY_PULL_ZONE_HOSTNAME is required");
    process.exit(1);
  }
  const badIds = ids.filter((id) => !mongoose.isValidObjectId(id));
  if (badIds.length) {
    console.error(`invalid --ids: ${badIds.join(", ")}`);
    process.exit(1);
  }

  await mongoose.connect(uri);

  const query = {
    hlsUrl: { $type: "string", $ne: "" },
    audioUrl: { $in: [null, ""] },
  };
  if (ids.length) query._id = { $in: ids };

  const total = await Song.countDocuments(query);
  let cursor = Song.find(query)
    .select("_id title duration hlsUrl audioUrl artist albumId")
    .populate("artist", "name")
    .populate("albumId", "title")
    .sort({ _id: 1 })
    .lean();
  if (limit) cursor = cursor.limit(limit);
  const songs = await cursor;

  const mode = dryRun
    ? " (dry-run)"
    : noUpload
      ? " (no-upload)"
      : noDb
        ? " (no-db)"
        : "";
  console.log(
    `[backfill-m4a] ${total} song(s) need m4a; processing ${songs.length}${mode}` +
      ` | deemix bitrate ${process.env.DEEMIX_BITRATE || "128"}, aac ${aacBitrate},` +
      ` max drift ${maxDrift}s, remux fallback ${remuxFallback ? "on" : "off"}`,
  );
  if (reportFile) console.log(`[backfill-m4a] report (remux / fail): ${reportFile}`);

  const stats = { planned: 0, ok: 0, remux: 0, skipped: 0, failed: 0 };
  let next = 0;
  let systemicInRow = 0;
  let abortReason = null;
  const worker = async () => {
    while (next < songs.length && !abortReason) {
      const song = songs[next++];
      try {
        stats[await processSong(song)]++;
        systemicInRow = 0;
      } catch (err) {
        if (err instanceof AbortRun) {
          abortReason = err.message;
          break;
        }
        stats.failed++;
        console.error(`[fail] "${song.title}" (${song._id}): ${err.message}`);
        await report("fail", song, err.message);
        if (!err.systemic) {
          systemicInRow = 0;
        } else if (++systemicInRow >= MAX_SYSTEMIC_IN_ROW) {
          abortReason = `${systemicInRow} songs in a row failed after retries (last: ${err.message})`;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (abortReason) {
    console.error(
      `[backfill-m4a] STOPPED: ${abortReason}\n` +
        "  Fix the cause and run the same command again: it continues with songs still without m4a.",
    );
  }

  console.log(
    `[backfill-m4a] done: ${dryRun ? `planned=${stats.planned} ` : ""}deemix=${stats.ok} remux=${stats.remux}` +
      ` skipped=${stats.skipped} failed=${stats.failed}`,
  );
  if (reportFile && (stats.remux || stats.failed)) {
    console.log(
      `[backfill-m4a] ${stats.remux} remux + ${stats.failed} fail listed in ${reportFile}`,
    );
  }
  await fs.rm(TEMP_ROOT, { recursive: true, force: true }).catch(() => {});
  await mongoose.disconnect();
  process.exit(stats.failed || abortReason ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
