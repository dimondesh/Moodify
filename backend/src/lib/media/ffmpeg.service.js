import ffmpeg from "fluent-ffmpeg";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import axios from "axios";
import fs from "fs/promises";
import path from "path";

ffmpeg.setFfmpegPath(ffmpegInstaller.path);

const ffprobePath = path.join(
  path.dirname(ffmpegInstaller.path),
  process.platform === "win32" ? "ffprobe.exe" : "ffprobe",
);
ffmpeg.setFfprobePath(ffprobePath);

const EXTINF_RE = /^#EXTINF:([\d.]+)/;

/** Store track length with centisecond precision (e.g. 238.67). */
export function roundTrackDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * 100) / 100;
}

function sumExtinfDuration(lines) {
  let total = 0;
  let hasSegments = false;

  for (const line of lines) {
    const match = line.match(EXTINF_RE);
    if (match) {
      total += Number.parseFloat(match[1]);
      hasSegments = true;
    }
  }

  return hasSegments && total > 0 ? total : null;
}

function findVariantReference(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (
      lines[i].startsWith("#EXT-X-STREAM-INF") &&
      lines[i + 1] &&
      !lines[i + 1].startsWith("#")
    ) {
      return lines[i + 1];
    }
  }
  return null;
}

async function readLocalPlaylist(manifestPath) {
  const text = await fs.readFile(manifestPath, "utf8");
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Sum #EXTINF from a local HLS manifest (follows one local variant if present).
 */
export async function getDurationFromHlsManifest(manifestPath) {
  let currentPath = manifestPath;
  const visited = new Set();

  while (true) {
    if (visited.has(currentPath)) return null;
    visited.add(currentPath);

    const lines = await readLocalPlaylist(currentPath);
    const variantRef = findVariantReference(lines);

    if (variantRef) {
      currentPath = path.resolve(path.dirname(currentPath), variantRef);
      continue;
    }

    const total = sumExtinfDuration(lines);
    return total ? roundTrackDuration(total) : null;
  }
}

async function fetchRemotePlaylist(url) {
  const { data } = await axios.get(url, {
    timeout: 20000,
    responseType: "text",
    validateStatus: (status) => status >= 200 && status < 300,
  });

  return data
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

async function probeRemoteHlsDuration(playlistUrl, visited = new Set()) {
  if (visited.has(playlistUrl)) return null;
  visited.add(playlistUrl);

  const lines = await fetchRemotePlaylist(playlistUrl);
  const variantRef = findVariantReference(lines);

  if (variantRef) {
    const variantUrl = new URL(variantRef, playlistUrl).href;
    return probeRemoteHlsDuration(variantUrl, visited);
  }

  const total = sumExtinfDuration(lines);
  return total ? roundTrackDuration(total) : null;
}

function probeWithFfprobe(url) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(url, (err, metadata) => {
      if (err) {
        reject(err);
        return;
      }
      const duration = metadata?.format?.duration;
      resolve(
        Number.isFinite(duration) && duration > 0 ? duration : null,
      );
    });
  });
}

export async function probeLocalDuration(filePath) {
  try {
    const seconds = await probeWithFfprobe(filePath);
    return seconds ? roundTrackDuration(seconds) : null;
  } catch (error) {
    console.warn(`[FFMPEG] ffprobe failed for ${filePath}:`, error.message);
    return null;
  }
}

/** Resolve duration from a remote media URL (HLS playlist or file). */
export async function probeMediaDuration(mediaUrl) {
  if (!mediaUrl) return null;

  try {
    const fromPlaylist = await probeRemoteHlsDuration(mediaUrl);
    if (fromPlaylist) return fromPlaylist;
  } catch (error) {
    console.warn(
      `[FFMPEG] HLS playlist parse failed for ${mediaUrl}:`,
      error.message,
    );
  }

  try {
    const fromFfprobe = await probeWithFfprobe(mediaUrl);
    if (fromFfprobe) return roundTrackDuration(fromFfprobe);
  } catch (error) {
    console.warn(`[FFMPEG] ffprobe failed for ${mediaUrl}:`, error.message);
  }

  return null;
}

/**
 * Transcodes an audio file into a highly compatible HLS format.
 * @param {string} inputPath - The local path to the source audio file.
 * @param {string} outputDir - The directory where HLS files will be created.
 * @returns {Promise<string>} Path to the master HLS manifest file.
 */
/**
 * AAC bitrate for songs and instrumentals (HLS and m4a). The source is a
 * lossy MP3 (deemix 128k): at 128k a second AAC generation audibly smears
 * highs, at 192k it adds almost nothing on top of the source.
 */
export const DEFAULT_AAC_BITRATE = "192k";

/** @param {{ bitrate?: string }} [options] AAC bitrate, default DEFAULT_AAC_BITRATE. */
export const transcodeToHls = (inputPath, outputDir, { bitrate = DEFAULT_AAC_BITRATE } = {}) => {
  return new Promise(async (resolve, reject) => {
    try {
      await fs.mkdir(outputDir, { recursive: true });
      const manifestPath = path.join(outputDir, "master.m3u8");

      console.log(`[FFMPEG] HLS: ${inputPath} → ${outputDir}`);

      ffmpeg(inputPath)
        .outputOptions([
          "-vn",
          "-c:a",
          "aac",
          "-b:a",
          bitrate,
          "-ar",
          "44100",
          "-ac",
          "2",
          "-profile:a",
          "aac_low",
          "-bsf:a",
          "aac_adtstoasc",
          "-hls_time",
          "10",
          "-hls_playlist_type",
          "vod",
          "-hls_list_size",
          "0",
          "-hls_segment_filename",
          `${outputDir}/segment%03d.ts`,
        ])
        .output(manifestPath)
        .format("hls")
        .on("start", (commandLine) => {
          console.log(`[FFMPEG] ${commandLine}`);
        })
        .on("end", () => {
          console.log(`[FFMPEG] HLS done: ${inputPath}`);
          resolve(manifestPath);
        })
        .on("error", (err, stdout, stderr) => {
          console.error(`[FFMPEG] HLS failed:`, err.message);
          if (stderr) console.error(`[FFMPEG] stderr:`, stderr);
          reject(err);
        })
        .run();
    } catch (error) {
      console.error(`[FFMPEG] HLS setup failed:`, error);
      reject(error);
    }
  });
};

function runFfmpeg(label, command) {
  return new Promise((resolve, reject) => {
    command
      .on("start", (commandLine) => console.log(`[FFMPEG] ${commandLine}`))
      .on("end", () => resolve())
      .on("error", (err, _stdout, stderr) => {
        console.error(`[FFMPEG] ${label} failed:`, err.message);
        if (stderr) console.error(`[FFMPEG] stderr:`, stderr);
        reject(err);
      })
      .run();
  });
}

/**
 * Encode once to AAC-LC in MP4 with moov up front (+faststart), so a browser
 * <audio> / mobile player can start and seek by HTTP Range.
 * @param {{ bitrate?: string }} [options] AAC bitrate, default DEFAULT_AAC_BITRATE.
 */
export async function encodeToM4a(inputPath, outPath, { bitrate = DEFAULT_AAC_BITRATE } = {}) {
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await runFfmpeg(
    "M4A encode",
    ffmpeg(inputPath)
      .outputOptions([
        "-vn",
        "-map",
        "0:a:0",
        "-c:a",
        "aac",
        "-b:a",
        bitrate,
        "-ar",
        "44100",
        "-ac",
        "2",
        "-profile:a",
        "aac_low",
        "-movflags",
        "+faststart",
      ])
      .format("mp4")
      .output(outPath),
  );
  return outPath;
}

/**
 * Cut HLS from an already-encoded .m4a without re-encoding: HLS and m4a carry
 * the same AAC frames (one encode, not two independent AAC copies).
 */
export async function segmentM4aToHls(m4aPath, outputDir) {
  await fs.mkdir(outputDir, { recursive: true });
  const manifestPath = path.join(outputDir, "master.m3u8");
  await runFfmpeg(
    "HLS segment",
    ffmpeg(m4aPath)
      .outputOptions([
        "-map",
        "0:a:0",
        "-c",
        "copy",
        "-hls_time",
        "10",
        "-hls_playlist_type",
        "vod",
        "-hls_list_size",
        "0",
        "-hls_segment_filename",
        `${outputDir}/segment%03d.ts`,
      ])
      .format("hls")
      .output(manifestPath),
  );
  return manifestPath;
}

/**
 * Repack an existing HLS rendition (local path or https URL) into a single
 * +faststart .m4a without re-encoding. Used by the catalog backfill.
 */
export async function remuxHlsToM4a(manifestPathOrUrl, outPath) {
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await runFfmpeg(
    "HLS→M4A remux",
    ffmpeg(manifestPathOrUrl)
      .inputOptions([
        "-protocol_whitelist",
        "file,http,https,tcp,tls,crypto",
        // A stalled CDN read fails after 30s instead of hanging the backfill.
        "-rw_timeout",
        "30000000",
      ])
      .outputOptions([
        "-map",
        "0:a:0",
        "-c",
        "copy",
        "-bsf:a",
        "aac_adtstoasc",
        "-movflags",
        "+faststart",
      ])
      .format("mp4")
      .output(outPath),
  );
  return outPath;
}
