import path from "path";
import fs from "fs/promises";
import * as mm from "music-metadata";
import { v4 as uuidv4 } from "uuid";
import {
  uploadDirectoryToBunny,
  putFileToBunny,
  deleteFromBunny,
  getPathFromUrl,
} from "./bunny.service.js";
import {
  transcodeToHls,
  encodeToM4a,
  segmentM4aToHls,
  getDurationFromHlsManifest,
  roundTrackDuration,
} from "./ffmpeg.service.js";

/**
 * Spike flag (docs/web-m4a-spike.md): also upload a single +faststart .m4a per
 * track next to HLS. Off by default so a deploy changes nothing on the CDN
 * until the m4a decision is made.
 */
export const isM4aUploadEnabled = () =>
  String(process.env.AUDIO_M4A_UPLOAD || "").toLowerCase() === "true";

/** HLS dir and m4a share one id: songs/hls/<id>/ ↔ songs/audio/<id>.m4a. */
export const m4aRemotePathForHlsUrl = (hlsUrl) => {
  const hlsPath = getPathFromUrl(hlsUrl);
  const m = hlsPath?.match(/^songs\/hls\/([^/]+)\/master\.m3u8$/);
  return m ? `songs/audio/${m[1]}.m4a` : null;
};

export const bunnyUrlForPath = (remotePath) =>
  `https://${process.env.BUNNY_PULL_ZONE_HOSTNAME}/${remotePath}`;

/** @param {{ bitrate?: string }} [options] AAC bitrate (HLS and m4a). */
export const processAndUploadSong = async (audioFilePath, options = {}) => {
  const workDir = path.join(process.cwd(), "temp_hls", uuidv4());
  const tempHlsDir = path.join(workDir, "hls");
  const withM4a = isM4aUploadEnabled();

  try {
    const mediaId = uuidv4();
    let manifestPath;
    let m4aPath = null;

    if (withM4a) {
      // Encode once; HLS is cut from the m4a with -c copy.
      m4aPath = path.join(workDir, "audio.m4a");
      await encodeToM4a(audioFilePath, m4aPath, options);
      manifestPath = await segmentM4aToHls(m4aPath, tempHlsDir);
    } else {
      manifestPath = await transcodeToHls(audioFilePath, tempHlsDir, options);
    }

    const hlsRemotePath = `songs/hls/${mediaId}`;
    await uploadDirectoryToBunny(tempHlsDir, hlsRemotePath);
    const hlsUrl = bunnyUrlForPath(`${hlsRemotePath}/master.m3u8`);

    let audioUrl = null;
    let audioRemotePath = null;
    if (m4aPath) {
      audioRemotePath = `songs/audio/${mediaId}.m4a`;
      try {
        await putFileToBunny(m4aPath, audioRemotePath, "audio/mp4");
      } catch (err) {
        await deleteFromBunny(`${hlsRemotePath}/`);
        throw err;
      }
      audioUrl = bunnyUrlForPath(audioRemotePath);
    }

    let duration = await getDurationFromHlsManifest(manifestPath);
    if (!duration) {
      const metadata = await mm.parseFile(audioFilePath);
      duration = roundTrackDuration(metadata.format.duration || 0);
    }

    return {
      hlsUrl,
      hlsRemotePath,
      audioUrl,
      audioRemotePath,
      duration,
    };
  } finally {
    await fs
      .rm(workDir, { recursive: true, force: true })
      .catch((err) =>
        console.error(`Failed to cleanup temp HLS dir ${workDir}:`, err),
      );
  }
};

/** Delete an HLS rendition (master.m3u8 + its directory of segments). */
export const deleteHlsByUrl = async (hlsUrl) => {
  const hlsPath = getPathFromUrl(hlsUrl);
  if (!hlsPath) return;
  await deleteFromBunny(hlsPath);
  const hlsDir = hlsPath.replace(/\/master\.m3u8$/, "");
  if (hlsDir && hlsDir !== hlsPath) await deleteFromBunny(`${hlsDir}/`);
};

/** Delete a single CDN file (e.g. .m4a) by its pull-zone URL. */
export const deleteFileByUrl = async (url) => {
  const remotePath = getPathFromUrl(url);
  if (remotePath) await deleteFromBunny(remotePath);
};

/** Main audio of a song: HLS + m4a. */
export const deleteSongAudioMedia = async (song) => {
  if (song?.hlsUrl) await deleteHlsByUrl(song.hlsUrl);
  if (song?.audioUrl) await deleteFileByUrl(song.audioUrl);
};

/** Instrumental stem of a song: HLS + m4a. */
export const deleteSongInstrumentalMedia = async (song) => {
  if (song?.instrumentalUrl) await deleteHlsByUrl(song.instrumentalUrl);
  if (song?.instrumentalAudioUrl) {
    await deleteFileByUrl(song.instrumentalAudioUrl);
  }
};
