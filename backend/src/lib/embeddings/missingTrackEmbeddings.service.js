import fs from "fs";
import os from "os";
import path from "path";
import axios from "axios";
import FormData from "form-data";
import { execFile } from "child_process";
import { promisify } from "util";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { Song } from "../../models/song.model.js";
import { VALID_SONG_EMBEDDING } from "../../constants/embedding.js";
import "../integrations/modalAuth.js";

const execFileAsync = promisify(execFile);

const DEFAULT_MAX_TRACKS = 30;
// Long enough for a cold start of the service on Modal.
const HEALTH_TIMEOUT_MS = 60000;
const TEMP_DIR = path.join(os.tmpdir(), "moodify-embed");

let running = false;
// Tracks that failed in this process (dead audioUrl, broken file). Skipped until
// the cron worker restarts so they do not eat the batch on every run.
const failedIds = new Set();

function embeddingServiceUrl() {
  return process.env.EMBEDDING_SERVICE_URL || "http://127.0.0.1:5006";
}

export async function isEmbeddingServiceUp() {
  try {
    const res = await axios.get(`${embeddingServiceUrl()}/`, {
      timeout: HEALTH_TIMEOUT_MS,
    });
    return res.status === 200;
  } catch {
    return false;
  }
}

function missingFilter() {
  return {
    audioUrl: { $nin: [null, ""] },
    $nor: [VALID_SONG_EMBEDDING],
    _id: { $nin: [...failedIds] },
  };
}

export async function countTracksMissingEmbedding() {
  return Song.countDocuments(missingFilter());
}

async function downloadAsMp3(audioUrl, outPath) {
  await execFileAsync(
    ffmpegInstaller.path,
    ["-y", "-i", audioUrl, "-c:a", "libmp3lame", "-q:a", "2", outPath],
    { maxBuffer: 10 * 1024 * 1024 },
  );
}

async function requestEmbedding(filePath) {
  const { size } = fs.statSync(filePath);
  if (size === 0) throw new Error("empty audio file after ffmpeg");

  const form = new FormData();
  form.append("file", fs.readFileSync(filePath), {
    filename: path.basename(filePath),
    contentType: "audio/mpeg",
    knownLength: size,
  });

  const { data } = await axios.post(`${embeddingServiceUrl()}/embed`, form, {
    headers: form.getHeaders(),
    timeout: 0,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });
  return data?.embedding;
}

/**
 * Embed up to `maxTracks` songs that have audio but no valid vector. Saving the
 * song fires the entity hooks, which refresh its album / artist / playlists.
 * @returns {{ skipped?: string, processed: number, failed: number, remaining: number }}
 */
export async function generateMissingTrackEmbeddings({
  maxTracks = Number(process.env.EMBEDDING_CRON_MAX_TRACKS) || DEFAULT_MAX_TRACKS,
} = {}) {
  if (running) return { skipped: "already running", processed: 0, failed: 0, remaining: 0 };
  running = true;

  try {
    const pending = await countTracksMissingEmbedding();
    if (pending === 0) {
      return { skipped: "nothing to do", processed: 0, failed: 0, remaining: 0 };
    }
    if (!(await isEmbeddingServiceUp())) {
      return {
        skipped: "embedding service is offline",
        processed: 0,
        failed: 0,
        remaining: pending,
      };
    }

    fs.mkdirSync(TEMP_DIR, { recursive: true });
    const ids = await Song.find(missingFilter())
      .select("_id")
      .limit(maxTracks)
      .lean();

    let processed = 0;
    let failed = 0;

    for (const { _id } of ids) {
      const tempFile = path.join(TEMP_DIR, `embed_${_id}.mp3`);
      try {
        const song = await Song.findById(_id);
        if (!song?.audioUrl) continue;

        await downloadAsMp3(song.audioUrl, tempFile);
        const vector = await requestEmbedding(tempFile);
        if (!Array.isArray(vector) || vector.length === 0) {
          throw new Error("embedding service returned an empty vector");
        }

        song.set("audioFeatures.embedding", vector);
        await song.save();
        processed += 1;
      } catch (error) {
        failed += 1;
        failedIds.add(String(_id));
        console.error(`[embed-cron] Failed ${_id}: ${error.message}`);
      } finally {
        fs.rmSync(tempFile, { force: true });
      }
    }

    return {
      processed,
      failed,
      remaining: await countTracksMissingEmbedding(),
    };
  } finally {
    running = false;
  }
}
