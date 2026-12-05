/**
 * Spike flag (docs/web-m4a-spike.md): play the single-file .m4a (`audioUrl` /
 * `instrumentalAudioUrl`) with a plain <audio src> instead of HLS.
 *
 * On when built with VITE_AUDIO_M4A=true, or per browser:
 *   localStorage.setItem("moodify:audio-m4a", "1")   // then reload
 * Off by default: production stays on HLS.
 */
const STORAGE_KEY = "moodify:audio-m4a";

export function isM4aPlaybackEnabled(): boolean {
  if (import.meta.env.VITE_AUDIO_M4A === "true") return true;
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Playback URL kind for a track under the current flag. */
export function pickM4aUrl(
  song: { audioUrl?: string | null; instrumentalAudioUrl?: string | null },
  instrumental: boolean,
): string | null {
  if (!isM4aPlaybackEnabled()) return null;
  return (instrumental ? song.instrumentalAudioUrl : song.audioUrl) || null;
}
