/** Playback speed presets (no pitch preservation), shared by web and mobile. */
export type PlaybackRatePreset = "slowed" | "normal" | "spedUp" | "custom";

export const PLAYBACK_RATE_PRESETS = {
  slowed: 0.85,
  normal: 1.0,
  spedUp: 1.25,
} as const;

export function inferPlaybackRatePreset(rate: number): PlaybackRatePreset {
  if (Math.abs(rate - PLAYBACK_RATE_PRESETS.slowed) < 0.001) return "slowed";
  if (Math.abs(rate - PLAYBACK_RATE_PRESETS.normal) < 0.001) return "normal";
  if (Math.abs(rate - PLAYBACK_RATE_PRESETS.spedUp) < 0.001) return "spedUp";
  return "custom";
}

export function resolvePlaybackRate(
  enabled: boolean,
  preset: PlaybackRatePreset,
  customRate: number,
): number {
  if (!enabled) return 1.0;
  if (preset === "custom") return customRate;
  return PLAYBACK_RATE_PRESETS[preset];
}
