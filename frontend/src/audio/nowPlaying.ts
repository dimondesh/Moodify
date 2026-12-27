/**
 * The system's Now Playing and the media keys. Chromium's media session belongs to a
 * media element, and the engine plays through Web Audio: an element with
 * silence plays along. PlaybackControls fills the session in.
 */
import type { NowPlaying } from "@moodify/shared/player/playerController";

/** Elements shorter than 5 s get no session. */
const SILENCE_SEC = 10;
const RATE = 8000;

function silentWav(): Blob {
  const frames = SILENCE_SEC * RATE;
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) =>
    [...s].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + frames, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, RATE, true);
  header.setUint32(28, RATE, true);
  header.setUint16(32, 1, true);
  header.setUint16(34, 8, true);
  text(36, "data");
  header.setUint32(40, frames, true);
  // 8-bit PCM is unsigned: 128 is silence.
  return new Blob([header, new Uint8Array(frames).fill(128)], { type: "audio/wav" });
}

let silence: HTMLAudioElement | null = null;

export function showNowPlaying({ isPlaying }: NowPlaying) {
  if (!silence) {
    if (!isPlaying) return;
    silence = new Audio(URL.createObjectURL(silentWav()));
    silence.loop = true;
  }
  if (isPlaying === !silence.paused) return;
  if (isPlaying) void silence.play().catch(() => {});
  else silence.pause();
}

export function hideNowPlaying() {
  silence?.pause();
}
