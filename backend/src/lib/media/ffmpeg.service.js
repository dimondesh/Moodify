import ffmpeg from "fluent-ffmpeg";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import fs from "fs/promises";
import path from "path";

ffmpeg.setFfmpegPath(ffmpegInstaller.path);

/** Store track length with centisecond precision (e.g. 238.67). */
export function roundTrackDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * 100) / 100;
}

/**
 * AAC bitrate for songs and instrumentals. The source is a lossy MP3 (deemix
 * 128k): at 128k a second AAC generation audibly smears highs, at 192k it
 * adds almost nothing on top of the source.
 */
export const DEFAULT_AAC_BITRATE = "192k";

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
