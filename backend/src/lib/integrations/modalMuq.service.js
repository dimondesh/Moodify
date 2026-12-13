import axios from "axios";

/**
 * MuQ-MuLan vector of a track from Modal (modal/muq_app.py).
 * @param {string} audioUrl - public HTTPS URL of the song .m4a
 * @returns {Promise<number[]>} 512 numbers, unit length
 */
export async function extractAudioVector(audioUrl) {
  const url = process.env.MODAL_MUQ_URL;
  const secret = process.env.MODAL_DEMUCS_SECRET;
  if (!url || !secret) {
    throw new Error("MODAL_MUQ_URL and MODAL_DEMUCS_SECRET must be set for audio features v2");
  }
  let data;
  try {
    ({ data } = await axios.post(
      url,
      { audio_url: audioUrl, secret },
      { timeout: 5 * 60 * 1000 },
    ));
  } catch (err) {
    const detail = err.response?.data?.detail;
    throw new Error(
      `Modal MuQ failed${err.response ? ` (${err.response.status})` : ""}: ${detail || err.message}`,
    );
  }
  if (data?.emb?.length !== 512) throw new Error("Modal MuQ returned no vector");
  return data.emb;
}
