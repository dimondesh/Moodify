/**
 * Whether and when the player mixes the current track into the next one
 * (phase 7a, crossfade). Pure logic, guarded by transitions.selfcheck.mjs.
 * The controller asks planTrackTransition() once it knows the next song, then
 * crossfadeStart() on every position update; the engine runs the fade itself
 * (Transition in src/audio/types.ts). AutoMix (7b) will add its own plan kind
 * here and fall back to the crossfade when it can't mix a pair.
 */

export const CROSSFADE_MAX_SEC = 12;
/** A manual skip while playing, crossfade on: a short fade. */
export const SKIP_FADE_SEC = 0.4;
/**
 * A manual skip while playing, crossfade off: the two decks overlap this
 * briefly. A cut left 5–33 ms of silence between a hard stop and a hard start,
 * heard as a double click (measured by src/dev/clickAutotest.ts).
 */
export const SKIP_DECLICK_SEC = 0.08;
/** Instrumental on/off: the vocal and instrumental files crossfade in sync over this. */
export const STEM_FADE_SEC = 0.35;
/** A fade never takes more than this share of either track. */
const MAX_TRACK_SHARE = 0.25;
/** Shorter than this (wall clock) it is not worth a fade: the track just ends. */
const MIN_FADE_SEC = 1;

export type TransitionTrack = {
  _id: string;
  duration: number;
  albumId?: string | null;
  trackNumber?: number | null;
};

export type TransitionInput = {
  /** Setting, seconds; 0 = off. */
  crossfadeSec: number;
  current: TransitionTrack;
  next: TransitionTrack | null;
  /** The store's currentPlaybackContext type. */
  contextType: string | null | undefined;
  shuffle: boolean;
};

export type TransitionPlan =
  | { kind: 'none'; reason: 'off' | 'noNext' | 'album' | 'short' }
  /** Start fading at `startAt` (track seconds), over `duration` track seconds. */
  | { kind: 'crossfade'; startAt: number; duration: number };

/**
 * Neighbouring tracks of one album, played as that album, flow into each
 * other (gapless, as on the record).
 */
export function isAlbumNeighbour(input: TransitionInput): boolean {
  const { current, next } = input;
  if (!next || input.contextType !== 'album' || input.shuffle) return false;
  if (!current.albumId || current.albumId !== next.albumId) return false;
  const a = current.trackNumber;
  const b = next.trackNumber;
  // Without track numbers the album order is all we know: still neighbours.
  if (typeof a !== 'number' || typeof b !== 'number') return true;
  return b === a + 1;
}

export function planTrackTransition(input: TransitionInput): TransitionPlan {
  const fade = Math.min(Math.max(0, input.crossfadeSec), CROSSFADE_MAX_SEC);
  if (fade <= 0) return { kind: 'none', reason: 'off' };
  if (!input.next) return { kind: 'none', reason: 'noNext' };
  if (isAlbumNeighbour(input)) return { kind: 'none', reason: 'album' };
  const duration = Math.min(
    fade,
    input.current.duration * MAX_TRACK_SHARE,
    input.next.duration > 0 ? input.next.duration * MAX_TRACK_SHARE : fade,
  );
  if (!(input.current.duration > 0) || duration < MIN_FADE_SEC) {
    return { kind: 'none', reason: 'short' };
  }
  return { kind: 'crossfade', startAt: input.current.duration - duration, duration };
}

/**
 * At track position `position` (seconds) and playback rate `rate`: start the
 * fade in `inSec` wall seconds, lasting `fadeSec` wall seconds. Past the start
 * point (a seek into the tail) the fade covers what is left; too little left
 * → null, the track ends and the next one starts gapless.
 */
export function crossfadeStart(
  plan: TransitionPlan,
  position: number,
  rate = 1,
): { inSec: number; fadeSec: number } | null {
  if (plan.kind !== 'crossfade') return null;
  const r = rate > 0 ? rate : 1;
  const end = plan.startAt + plan.duration;
  if (position < plan.startAt) {
    return { inSec: (plan.startAt - position) / r, fadeSec: plan.duration / r };
  }
  const left = (end - position) / r;
  if (left < MIN_FADE_SEC) return null;
  return { inSec: 0, fadeSec: left };
}

/** Equal-power fade curves (cos/sin): the summed power stays 1 all the way. */
export function equalPowerCurves(steps = 64): { fadeOut: Float32Array; fadeIn: Float32Array } {
  const fadeOut = new Float32Array(steps);
  const fadeIn = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const x = i / (steps - 1);
    fadeOut[i] = Math.cos((x * Math.PI) / 2);
    fadeIn[i] = Math.sin((x * Math.PI) / 2);
  }
  return { fadeOut, fadeIn };
}
