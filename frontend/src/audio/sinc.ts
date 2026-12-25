/** Windowed-sinc interpolation: file rate → context rate, and the speed setting. */
export const SINC_HALF = 16;
const TAPS = SINC_HALF * 2;
const PHASES = 512;
const KAISER_BETA = 9;

const bessel0 = (x: number) => {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
};

const tables = new Map<number, Float32Array>();

/** `step`: input frames per output frame; above 1 the cutoff goes down with it. */
export function sincTable(step: number): Float32Array {
  const cutoff = Math.round((step > 1 ? 1 / step : 1) * 0.97 * 100) / 100;
  const known = tables.get(cutoff);
  if (known) return known;
  const table = new Float32Array((PHASES + 1) * TAPS);
  const norm = bessel0(KAISER_BETA);
  for (let p = 0; p <= PHASES; p++) {
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
      const x = i - (SINC_HALF - 1) - p / PHASES;
      const r = Math.max(-1, Math.min(1, x / SINC_HALF));
      const window = bessel0(KAISER_BETA * Math.sqrt(1 - r * r)) / norm;
      const px = Math.PI * cutoff * x;
      const v = (Math.abs(px) < 1e-9 ? 1 : Math.sin(px) / px) * window;
      table[p * TAPS + i] = v;
      sum += v;
    }
    for (let i = 0; i < TAPS; i++) table[p * TAPS + i] /= sum;
  }
  tables.set(cutoff, table);
  return table;
}

/** The signal at fractional index `at`; `read(i)` gives one input sample. */
export function sincAt(table: Float32Array, at: number, read: (index: number) => number): number {
  const base = Math.floor(at);
  const phase = (at - base) * PHASES;
  const p = Math.floor(phase);
  const mix = phase - p;
  const row = p * TAPS;
  const first = base - (SINC_HALF - 1);
  let sum = 0;
  for (let i = 0; i < TAPS; i++) {
    const a = table[row + i];
    sum += read(first + i) * (a + (table[row + TAPS + i] - a) * mix);
  }
  return sum;
}
