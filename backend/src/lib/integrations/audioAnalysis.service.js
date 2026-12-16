import axios from "axios";
import FormData from "form-data";
import { createReadStream } from "fs";
import path from "path";
import { SongMix } from "../../models/songMix.model.js";
import { analyzeAndSaveSongFeatures } from "../recommendations/audioFeatures.service.js";
import { tagSongAndSave } from "../recommendations/songTags.service.js";

const analyzeAudioFeatures = async (audioFilePath) => {
  try {
    const ANALYSIS_SERVICE_URL =
      process.env.ANALYSIS_SERVICE_URL || "http://127.0.0.1:5001";
    const EMBEDDING_SERVICE_URL =
      process.env.EMBEDDING_SERVICE_URL || "http://127.0.0.1:5006";

    const formDataForAnalysis = new FormData();
    formDataForAnalysis.append("file", createReadStream(audioFilePath), {
      filename: path.basename(audioFilePath),
      contentType: "audio/mpeg",
    });

    const formDataForEmbed = new FormData();
    formDataForEmbed.append("file", createReadStream(audioFilePath), {
      filename: path.basename(audioFilePath),
      contentType: "audio/mpeg",
    });

    const [analysisResponse, embedResponse] = await Promise.allSettled([
      axios.post(`${ANALYSIS_SERVICE_URL}/analyze`, formDataForAnalysis, {
        headers: { ...formDataForAnalysis.getHeaders() },
        timeout: 300000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      }),
      axios.post(`${EMBEDDING_SERVICE_URL}/embed`, formDataForEmbed, {
        headers: { ...formDataForEmbed.getHeaders() },
        timeout: 300000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      }),
    ]);

    // `mix`: AutoMix analysis (analyzer/mix.py), stored apart from the song by
    // applyAudioAnalysis.
    let result = { bpm: null, camelot: null, beats: [], embedding: null, mix: null };

    if (analysisResponse.status === "fulfilled") {
      result.bpm = analysisResponse.value.data.bpm || null;
      result.camelot = analysisResponse.value.data.camelot || null;
      result.beats = analysisResponse.value.data.beats || [];
      result.mix = analysisResponse.value.data.mix || null;
    } else {
      console.error(
        "[AudioAnalysis] BPM failed:",
        analysisResponse.reason.message,
      );
    }

    if (embedResponse.status === "fulfilled") {
      result.embedding = embedResponse.value.data.embedding || null;
    } else {
      console.error(
        "[AudioAnalysis] Embedding failed:",
        embedResponse.reason.message,
      );
    }

    return result;
  } catch (error) {
    console.error(`[AudioAnalysis] Fatal:`, error.message);
    throw new Error(`Failed to analyze audio: ${error.message}`);
  }
};

/** Upsert a song's AutoMix analysis. */
const saveSongMix = (songId, mix) =>
  SongMix.updateOne(
    { song: songId },
    { $set: { version: mix.version, mix } },
    { upsert: true },
  );

/**
 * Store analyzeAudioFeatures() output: audio features on the song, the AutoMix
 * analysis in SongMix (a failure there only warns).
 */
const applyAudioAnalysis = async (song, features) => {
  const { mix, ...audioFeatures } = features;
  song.audioFeatures = audioFeatures;
  await song.save();
  // Never fails the ingest: backfillAudioV2.js computes what is missing later.
  if (process.env.RECS_V2 === "1") {
    try {
      await analyzeAndSaveSongFeatures(song);
      await tagSongAndSave(song);
    } catch (err) {
      console.warn(`[AudioAnalysis] Features/tags v2 failed for ${song._id}:`, err.message);
    }
  }
  if (!mix) return;
  try {
    await saveSongMix(song._id, mix);
  } catch (err) {
    console.warn(`[AudioAnalysis] Mix save failed for ${song._id}:`, err.message);
  }
};

export { analyzeAudioFeatures, applyAudioAnalysis, saveSongMix };
