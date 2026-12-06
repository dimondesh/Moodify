import path from "path";
import fs from "fs/promises";
import * as mm from "music-metadata";
import { v4 as uuidv4 } from "uuid";
import {
  putFileToBunny,
  deleteFromBunny,
  getPathFromUrl,
} from "./bunny.service.js";
import { encodeToM4a, roundTrackDuration } from "./ffmpeg.service.js";

export const bunnyUrlForPath = (remotePath) =>
  `https://${process.env.BUNNY_PULL_ZONE_HOSTNAME}/${remotePath}`;

export const audioRemotePathForId = (mediaId) => `songs/audio/${mediaId}.m4a`;

export const processAndUploadSong = async (audioFilePath, options = {}) => {
  const workDir = path.join(process.cwd(), "temp_hls", uuidv4());

  try {
    const mediaId = uuidv4();
    const m4aPath = path.join(workDir, "audio.m4a");
    await encodeToM4a(audioFilePath, m4aPath, options);

    const { format } = await mm.parseFile(m4aPath, { duration: true });
    const duration = roundTrackDuration(format.duration || 0);
    if (!duration) throw new Error("Could not read duration of the encoded m4a");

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

/** Delete a single CDN file (e.g. .m4a) by its pull-zone URL. */
export const deleteFileByUrl = async (url) => {
  const remotePath = getPathFromUrl(url);
  if (remotePath) await deleteFromBunny(remotePath);
};

export const deleteSongAudioMedia = async (song) => {
  if (song?.audioUrl) await deleteFileByUrl(song.audioUrl);
};

export const deleteSongInstrumentalMedia = async (song) => {
  if (song?.instrumentalAudioUrl) {
    await deleteFileByUrl(song.instrumentalAudioUrl);
  }
};
