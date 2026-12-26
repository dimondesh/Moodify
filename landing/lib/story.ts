/** Steps of the pinned scene: hero, voice, AutoMix, mixes, devices. */
export const STEPS = 5;

/** What the scroll and the voice switch say; the canvas reads it every frame. */
export interface SceneState {
  /** Steps with a rest on each one. */
  progress: number;
  /** Steps as they were scrolled. */
  raw: number;
  voice: boolean;
  /** The visitor stopped the movement that goes on by itself. */
  paused: boolean;
}

export const clamp = (x: number) => Math.min(Math.max(x, 0), 1);
export const ease = (x: number) => x * x * (3 - 2 * x);
export const mix = (a: number, b: number, share: number) => a + (b - a) * share;

/** Scroll position in steps, with a rest on every step. */
export function restingProgress(raw: number) {
  const step = Math.min(Math.floor(raw), STEPS - 1);
  return Math.min(step + ease(clamp((raw - step - 0.3) / 0.4)), STEPS - 1);
}

/** Value between the steps' own values. */
export function between(values: number[], progress: number) {
  const step = Math.min(Math.floor(progress), values.length - 2);
  return mix(values[step], values[step + 1], progress - step);
}
