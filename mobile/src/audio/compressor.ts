/**
 * Gain computer of the normalization compressor. react-native-audio-api 1.0.2
 * has no DynamicsCompressorNode, so effects.ts measures the level in JS and
 * rides a GainNode behind a short delay (lookahead). The curve copies what
 * the web's DynamicsCompressorNode does with NORMALIZATION_PARAMS: soft knee
 * (30 dB) around the threshold, then 1:ratio, plus the automatic makeup gain
 * of the Web Audio compressor (Chrome: (1 / gain at 0 dBFS) ^ 0.6).
 * Pure functions: checked by compressor.selfcheck.mjs.
 */
import type { CompressorParams } from '@moodify/shared/lib/audioEffects';

export const KNEE_DB = 30;
/** Below this the input counts as silence (no gain change). */
export const SILENCE_DB = -100;

/** Static curve: output level (dBFS) for a steady input level (dBFS). */
export function curveDb(inputDb: number, { threshold, ratio }: CompressorParams, knee = KNEE_DB): number {
  const over = inputDb - threshold;
  if (2 * over < -knee) return inputDb;
  if (2 * Math.abs(over) <= knee) {
    const x = over + knee / 2;
    return inputDb + ((1 / ratio - 1) * x * x) / (2 * knee);
  }
  return threshold + over / ratio;
}

/** Automatic makeup gain (dB), as the Web Audio compressor applies it. */
export function makeupDb(params: CompressorParams, knee = KNEE_DB): number {
  return -0.6 * curveDb(0, params, knee);
}

/** Gain (dB) to apply to a signal whose peak is `peakDb`, makeup included. */
export function gainDb(peakDb: number, params: CompressorParams, knee = KNEE_DB): number {
  const reduction = peakDb <= SILENCE_DB ? 0 : curveDb(peakDb, params, knee) - peakDb;
  return reduction + makeupDb(params, knee);
}

/** Peak of a block of samples, dBFS. */
export function peakDb(samples: ArrayLike<number>): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
  }
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);

/**
 * Safety clipper behind the makeup gain, for peaks that get past the JS
 * detector (a stalled JS thread). The shaper sees the signal halved, so the
 * curve covers ±2 (+6 dBFS): straight up to -1 dBFS, then a tanh shoulder
 * that never exceeds 1.
 */
export function limiterCurve(points = 2048): Float32Array {
  const knee = 0.89;
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const x = ((i / (points - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}
