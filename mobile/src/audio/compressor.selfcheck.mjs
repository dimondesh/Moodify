// Guards the normalization compressor math (mobile phase 6): the curve must
// match the web's DynamicsCompressorNode settings, makeup must not push a
// full-scale peak over 0 dBFS, and the safety clipper must stay under 1.
// Run from the repo root: node mobile/src/audio/compressor.selfcheck.mjs  (Node >= 23.5)
import assert from 'node:assert/strict';

const { curveDb, makeupDb, gainDb, peakDb, dbToGain, limiterCurve, KNEE_DB } = await import(
  './compressor.ts'
);
const { NORMALIZATION_PARAMS } = await import('../../../packages/shared/src/lib/audioEffects.ts');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

for (const [mode, p] of Object.entries(NORMALIZATION_PARAMS)) {
  // Below the knee: untouched.
  near(curveDb(p.threshold - KNEE_DB, p), p.threshold - KNEE_DB);
  // Above the knee: 1:ratio.
  near(curveDb(p.threshold + 20, p), p.threshold + 20 / p.ratio);
  // Continuous at both knee edges.
  for (const edge of [p.threshold - KNEE_DB / 2, p.threshold + KNEE_DB / 2]) {
    near(curveDb(edge - 1e-9, p), curveDb(edge + 1e-9, p), 1e-6);
  }
  // Monotonic and never louder than the input.
  let prev = -Infinity;
  for (let x = -90; x <= 6; x += 0.5) {
    const y = curveDb(x, p);
    assert.ok(y >= prev, `${mode}: curve not monotonic at ${x}`);
    assert.ok(y <= x + 1e-9, `${mode}: curve boosts at ${x}`);
    prev = y;
  }
  // Makeup: positive, and a 0 dBFS peak stays under 0 dBFS.
  const m = makeupDb(p);
  assert.ok(m > 0, `${mode}: makeup ${m}`);
  assert.ok(gainDb(0, p) < 0, `${mode}: full-scale peak would clip`);
  // Silence: only the makeup.
  near(gainDb(-Infinity, p), m);
  // Louder input → less gain.
  assert.ok(gainDb(-6, p) < gainDb(-30, p));
}

// Values the web compressor gives (hard-knee part): normal = -18 dB, 2.5:1.
near(curveDb(0, NORMALIZATION_PARAMS.normal), -10.8);
near(makeupDb(NORMALIZATION_PARAMS.normal), 6.48);

near(peakDb([0, -0.5, 0.25]), 20 * Math.log10(0.5));
assert.equal(peakDb(new Float32Array(8)), -Infinity);
near(dbToGain(-6.0206), 0.5, 1e-4);

const curve = limiterCurve(1025);
assert.equal(curve.length, 1025);
near(curve[512], 0);
for (let i = 0; i < curve.length; i++) {
  assert.ok(Math.abs(curve[i]) <= 1, `clipper exceeds 1 at ${i}`);
  if (i > 0) assert.ok(curve[i] >= curve[i - 1], `clipper not monotonic at ${i}`);
}
// Linear below -1 dBFS (input halved: index for 0.5 real amplitude = 0.25 in shaper units).
const idx = (v) => Math.round(((v / 2 + 1) / 2) * 1024);
near(curve[idx(0.5)], 0.5, 0.01);

console.log('compressor selfcheck: ok');
