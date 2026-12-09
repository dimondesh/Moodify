/**
 * Audio effect settings shared by the web (frontend/src/lib/webAudio.ts) and
 * mobile (mobile/src/audio/effects.ts): EQ bands and presets, reverb rooms,
 * normalization modes and their compressor parameters.
 */
export type NormalizationMode = "off" | "loud" | "normal" | "quiet";
export type ReverbRoomSize = "small" | "medium" | "large";

export const defaultFrequencies = ["60", "310", "1000", "3000", "6000", "12000"];

/** Range of one EQ band in dB (the web's sliders). */
export const EQ_GAIN_MIN = -12;
export const EQ_GAIN_MAX = 12;

export interface EqualizerPreset {
  name: string;
  gains: { [key: string]: number };
}

const bands = (values: number[]) =>
  Object.fromEntries(defaultFrequencies.map((freq, i) => [freq, values[i]]));

export const equalizerPresets: EqualizerPreset[] = [
  { name: "flat", gains: bands([0, 0, 0, 0, 0, 0]) },
  { name: "bassBoost", gains: bands([6, 3, 0, -1, -2, -3]) },
  { name: "vocalBoost", gains: bands([-3, 2, 5, 3, 1, 0]) },
  { name: "trebleBoost", gains: bands([-3, -2, 0, 3, 5, 6]) },
  { name: "rock", gains: bands([4, -2, -1, 2, 4, 5]) },
  { name: "pop", gains: bands([2, 3, 0, -2, 1, 2]) },
  { name: "acoustic", gains: bands([3, 0, -1, -2, 1, 3]) },
  { name: "electronic", gains: bands([5, 0, -2, 3, 5, 4]) },
  { name: "jazz", gains: bands([2, 0, -2, -1, 2, 4]) },
  { name: "classical", gains: bands([0, 0, 0, 0, 0, 0]) },
  { name: "dance", gains: bands([5, 0, -1, 2, 4, 5]) },
  { name: "rnb", gains: bands([4, 0, -1, 2, 3, 4]) },
  { name: "lounge", gains: bands([3, 1, -1, -2, -1, 1]) },
  { name: "gaming", gains: bands([4, 0, 1, 3, 5, 4]) },
  { name: "speech", gains: bands([-6, -2, 4, 6, 4, 2]) },
  { name: "custom", gains: bands([0, 0, 0, 0, 0, 0]) },
];

export const REVERB_ROOM_SIZES: ReverbRoomSize[] = ["small", "medium", "large"];

/** Impulse responses: web serves them from /ir, mobile bundles the same files. */
export const reverbIRFiles: Record<ReverbRoomSize, string> = {
  small: "small-room.wav",
  medium: "medium-room.wav",
  large: "large-hall.wav",
};

export const NORMALIZATION_MODES: NormalizationMode[] = ["off", "loud", "normal", "quiet"];

export interface CompressorParams {
  /** dB */
  threshold: number;
  ratio: number;
  /** seconds */
  attack: number;
  /** seconds */
  release: number;
}

/**
 * Normalization = a DynamicsCompressor with these settings (knee left at the
 * Web Audio default, 30 dB). "off" takes the compressor out of the graph.
 */
export const NORMALIZATION_PARAMS: Record<Exclude<NormalizationMode, "off">, CompressorParams> = {
  loud: { threshold: -12, ratio: 3, attack: 0.01, release: 0.2 },
  normal: { threshold: -18, ratio: 2.5, attack: 0.008, release: 0.3 },
  quiet: { threshold: -24, ratio: 2, attack: 0.005, release: 0.4 },
};

/** DynamicsCompressorNode's default knee. */
export const COMPRESSOR_KNEE_DB = 30;
