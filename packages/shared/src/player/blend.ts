/**
 * The AutoMix blend as the full-screen player shows it: the store's current
 * song is already the next one from the start of the blend, the screen turns
 * into it on the drop, all texts at once. A quick blend has no drop: its texts
 * change with the song, only the cover and the colour dissolve. The controller publishes the running blend here;
 * blendFrame() says what a moment of it looks like (guarded by
 * blend.selfcheck.mjs), the same on desktop and mobile.
 */
import type { Song } from '../types';
import type { PlayerStore } from './playerStore';

export interface Blend {
  /** The track going out. */
  from: Song;
  /** The player just before the switch: what is around the track (context, autoplay) belongs to it too. */
  before: PlayerStore;
  toId: string;
  /** Tempos not matched: a plain dissolve, no drop. */
  quick: boolean;
  /** Two tracks of one release: its cover stays where it is. */
  sameCover: boolean;
  /** Seconds from the start of the blend to the drop. */
  drop: number;
  /** Seconds since the start, by the audio clock (it stops on pause). */
  elapsed(): number;
  /** The outgoing track's length as the player showed it: up to where the blend starts. */
  duration: number;
  /** Where the outgoing track is, seconds. */
  fromPosition(): number;
}

let blend: Blend | null = null;
const listeners = new Set<() => void>();

export const getBlend = () => blend;

export function setBlend(next: Blend | null) {
  if (blend === next) return;
  blend = next;
  listeners.forEach((listener) => listener());
}

/** What is shown is still the outgoing song's, until the drop. */
export const holdsUntilDrop = (b: Blend) => !b.quick;

export function subscribeBlend(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The new track takes over the screen in this long after the drop. */
const REVEAL_SEC = 1.1;

/** When the picture is the new track's alone. */
export function blendEnd(quick: boolean, drop: number): number {
  'worklet';
  return quick ? drop * 2 : drop + REVEAL_SEC;
}

/** Share of the width where the next track's colour fades in at its edge. */
export const COLOR_EDGE = 0.6;

/** The layer of the next colour (#rrggbb), 1 + COLOR_EDGE wide: a soft edge without a visible line, then solid. */
export function colorGradient(hex: string): string {
  const steps = 8;
  const stops = Array.from({ length: steps + 1 }, (_, i) => {
    const x = i / steps;
    const alpha = Math.round(x * x * (3 - 2 * x) * 255);
    const at = (x * COLOR_EDGE * 100) / (1 + COLOR_EDGE);
    return `${hex}${alpha.toString(16).padStart(2, '0')} ${at.toFixed(2)}%`;
  });
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/**
 * The player as shown until the drop. The shuffle and repeat buttons still
 * answer at once, unless autoplay took over with this blend and turned them off.
 */
export function shownModes(s: PlayerStore, held: Blend | null) {
  const from = held && s.isAutoplayActive ? held.before : s;
  const { isAutoplayActive } = from;
  return {
    isAutoplayActive,
    shuffleMode: isAutoplayActive ? ('off' as const) : from.shuffleMode,
    repeatMode: isAutoplayActive ? ('off' as const) : from.repeatMode,
  };
}

/** Sparkles next to the artist: the track came from autoplay or smart shuffle. */
export function showsSparkles(s: PlayerStore): boolean {
  if (s.currentSongFromUserQueue) return false;
  if (s.isAutoplayActive) return true;
  if (s.shuffleMode !== 'smart' || !s.currentSong?._id) return false;
  return s.smartShuffleTrackIds.includes(s.currentSong._id);
}

export interface BlendCover {
  /** Shift, as a share of the cover's size. */
  x: number;
  scale: number;
  opacity: number;
}

export interface BlendFrame {
  /** How far the next colour got from the right edge, in widths: 1 + COLOR_EDGE covers all. */
  colorReach: number;
  colorOpacity: number;
  /** The outgoing cover lies over the incoming one. */
  from: BlendCover;
  to: BlendCover;
}

/**
 * What the screen shows `t` seconds into a blend. Nothing starts or stops with
 * a jerk: before the drop everything sets off unnoticed and gathers speed, on
 * the drop it takes off at once and settles for long.
 */
export function blendFrame(quick: boolean, drop: number, t: number, sameCover = false): BlendFrame {
  'worklet';
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  /** Slow at both ends. */
  const ease = (x: number) => {
    const c = clamp(x);
    return c * c * c * (c * (c * 6 - 15) + 10);
  };
  /** Still at first, fast almost at once, a long way to stop. */
  const settle = (x: number) => ease(1 - (1 - clamp(x)) * (1 - clamp(x)));
  const span = Math.max(drop, 0.01);
  const p = clamp(t / span);
  const after = t - span;

  if (quick) {
    const x = ease(t / (span * 2));
    return {
      colorReach: 1 + COLOR_EDGE,
      colorOpacity: x,
      from: { x: 0, scale: 1, opacity: 1 - x },
      to: { x: 0, scale: 1, opacity: 1 },
    };
  }

  const apart = sameCover ? 0 : ease(p);
  const u = clamp(after / REVEAL_SEC);
  const fill = settle(u);
  const leave = sameCover ? 0 : fill;
  const full = 1 + COLOR_EDGE;
  const reach = 0.85;
  // The colour goes into the drop at the speed it has gathered.
  const carried = ((2 * reach) / span) * REVEAL_SEC * u * Math.pow(1 - u, 3);
  return {
    colorReach: Math.min(full, reach * p * p + (full - reach) * fill + carried),
    colorOpacity: 1,
    // The two together take the place of one cover, so nothing else has to move.
    from: { x: -0.1 * apart - 0.12 * leave, scale: 1 - 0.2 * apart - 0.1 * leave, opacity: 1 - fill },
    to: { x: 0.16 * apart * (1 - fill), scale: 1 - 0.32 * apart * (1 - fill), opacity: 1 },
  };
}
