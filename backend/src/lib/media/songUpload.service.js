import path from "path";
import fs from "fs/promises";
import * as mm from "music-metadata";
import { v4 as uuidv4 } from "uuid";
import {
  putFileToBunny,
  deleteFromBunny,
  getPathFromUrl,
} from "./bunny.service.js";
import {
  encodeToM4a,
  probeLocalDuration,
  roundTrackDuration,
} from "./ffmpeg.service.js";

/**
 * Legacy HLS dir and m4a share one id: songs/hls/<id>/ ↔ songs/audio/<id>.m4a.
 * Only the m4a backfill / HLS removal scripts need this.
 */
export const m4aRemotePathForHlsUrl = (hlsUrl) => {
  const hlsPath = getPathFromUrl(hlsUrl);
  const m = hlsPath?.match(/^songs\/hls\/([^/]+)\/master\.m3u8$/);
  return m ? `songs/audio/${m[1]}.m4a` : null;
};

export const bunnyUrlForPath = (remotePath) =>
  `https://${process.env.BUNNY_PULL_ZONE_HOSTNAME}/${remotePath}`;

export const audioRemotePathForId = (mediaId) => `songs/audio/${mediaId}.m4a`;

export const processAndUploadSong = async (audioFilePath, options = {}) => {
  const workDir = path.join(process.cwd(), "temp_hls", uuidv4());

  try {
    const mediaId = uuidv4();
    const m4aPath = path.join(workDir, "audio.m4a");
    await encodeToM4a(audioFilePath, m4aPath, options);

    let duration = await probeLocalDuration(m4aPath);
    if (!duration) {
      const metadata = await mm.parseFile(audioFilePath);
      duration = roundTrackDuration(metadata.format.duration || 0);
    }

    const audioRemotePath = audioRemotePathForId(mediaId);
    await putFileToBunny(m4aPath, audioRemotePath, "audio/mp4");

    return {
      audioUrl: bunnyUrlForPath(audioRemotePath),
      audioRemotePath,
      duration,
    };
  } finally {
    await fs
      .rm(workDir, { recursive: true, force: true })
      .catch((err) =>
        console.error(`Failed to cleanup temp dir ${workDir}:`, err),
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

export const deleteSongAudioMedia = async (song) => {
  if (song?.hlsUrl) await deleteHlsByUrl(song.hlsUrl);
  if (song?.audioUrl) await deleteFileByUrl(song.audioUrl);
};

export const deleteSongInstrumentalMedia = async (song) => {
  if (song?.instrumentalUrl) await deleteHlsByUrl(song.instrumentalUrl);
  if (song?.instrumentalAudioUrl) {
    await deleteFileByUrl(song.instrumentalAudioUrl);
  }
};
