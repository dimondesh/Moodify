// Guards the picture of an AutoMix blend: it starts as the old track, ends as
// the new one, and never jumps.
// Run from the repo root: node packages/shared/src/player/blend.selfcheck.mjs  (Node >= 23.5)
import assert from 'node:assert/strict';

const { blendFrame, blendEnd, colorGradient, COLOR_EDGE } = await import('./blend.ts');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

for (const [quick, drop] of [[false, 15], [false, 1.5], [true, 1]]) {
  const start = blendFrame(quick, drop, 0);
  near(start.colorReach * start.colorOpacity, 0);
  near(start.from.opacity, 1);
  near(start.from.scale, 1);
  near(start.from.x, 0);

  for (const t of [blendEnd(quick, drop), blendEnd(quick, drop) + 60]) {
    const end = blendFrame(quick, drop, t);
    near(end.colorReach, 1 + COLOR_EDGE);
    near(end.colorOpacity, 1);
    near(end.from.opacity, 0);
    assert.deepEqual(end.to, { x: 0, scale: 1, opacity: 1 });
  }

  // Sets off unnoticed, whatever moves.
  const early = blendFrame(quick, drop, drop * 0.05);
  assert.ok(early.colorReach * early.colorOpacity < 0.01);
  for (const x of [early.from.scale, early.from.opacity]) assert.ok(x > 0.99);

  // No jumps, and the two covers never leave the place of one.
  const numbers = (f) => [f.colorReach / 2, f.colorOpacity, ...Object.values(f.from), ...Object.values(f.to)];
  let prev = numbers(start);
  for (let t = 0; t <= blendEnd(quick, drop); t += 1 / 120) {
    const f = blendFrame(quick, drop, t);
    const now = numbers(f);
    now.forEach((n, i) => assert.ok(Math.abs(n - prev[i]) < 0.06, `jump of #${i} at ${t.toFixed(3)}s`));
    prev = now;
    assert.ok(Math.abs(f.to.x) + f.to.scale / 2 <= 0.5 + 1e-9);
    if (t < drop) assert.ok(Math.abs(f.from.x) + f.from.scale / 2 <= 0.5 + 1e-9);
  }
}

// One release: its cover doesn't move.
for (const t of [0, 5, 10, 10.4, 12]) {
  const f = blendFrame(false, 10, t, true);
  assert.deepEqual([f.from.x, f.from.scale, f.to.x, f.to.scale].map((n) => n + 0), [0, 1, 0, 1]);
}

assert.match(colorGradient('#1a2b3c'), /^linear-gradient\(to right, #1a2b3c00 0\.00%, .*#1a2b3cff 37\.50%\)$/);

console.log('blend selfcheck: ok');
