// Guards the crossfade decision (mobile phase 7a): off by default, never
// between neighbouring tracks of an album played as that album, never longer
// than a quarter of either track, and a seek into the tail fades what is left.
// Run from the repo root: node packages/shared/src/player/transitions.selfcheck.mjs  (Node >= 23.5)
import assert from 'node:assert/strict';

const { planTrackTransition, crossfadeStart, equalPowerCurves, isAlbumNeighbour, CROSSFADE_MAX_SEC } =
  await import('./transitions.ts');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const track = (id, duration, albumId = null, trackNumber = null) => ({ _id: id, duration, albumId, trackNumber });
const base = {
  crossfadeSec: 6,
  current: track('a', 200, 'al1', 3),
  next: track('b', 180, 'al2', 1),
  contextType: 'playlist',
  shuffle: false,
};

// Off and no next song: no mix.
assert.deepEqual(planTrackTransition({ ...base, crossfadeSec: 0 }), { kind: 'none', reason: 'off' });
assert.deepEqual(planTrackTransition({ ...base, next: null }), { kind: 'none', reason: 'noNext' });

// Plain case: start N seconds before the end.
assert.deepEqual(planTrackTransition(base), { kind: 'crossfade', startAt: 194, duration: 6 });
// The setting is capped.
assert.equal(planTrackTransition({ ...base, crossfadeSec: 60 }).duration, CROSSFADE_MAX_SEC);

// Album played as an album: neighbours are gapless…
const albumNext = { ...base, contextType: 'album', next: track('b', 180, 'al1', 4) };
assert.deepEqual(planTrackTransition(albumNext), { kind: 'none', reason: 'album' });
// …also without track numbers…
assert.equal(isAlbumNeighbour({ ...albumNext, current: track('a', 200, 'al1'), next: track('b', 180, 'al1') }), true);
// …but not in shuffle, not out of order (user queue), not from another context.
assert.equal(planTrackTransition({ ...albumNext, shuffle: true }).kind, 'crossfade');
assert.equal(planTrackTransition({ ...albumNext, next: track('b', 180, 'al1', 7) }).kind, 'crossfade');
assert.equal(planTrackTransition({ ...albumNext, contextType: 'playlist' }).kind, 'crossfade');
assert.equal(planTrackTransition({ ...albumNext, next: track('b', 180, 'al9', 4) }).kind, 'crossfade');

// Short tracks: at most a quarter of either; under 1 s no fade at all.
assert.equal(planTrackTransition({ ...base, crossfadeSec: 12, current: track('a', 20) }).duration, 5);
assert.equal(planTrackTransition({ ...base, crossfadeSec: 12, next: track('b', 16) }).duration, 4);
assert.deepEqual(planTrackTransition({ ...base, current: track('a', 3) }), { kind: 'none', reason: 'short' });
// Unknown next duration does not limit the fade.
assert.equal(planTrackTransition({ ...base, next: track('b', 0) }).duration, 6);

// When to start.
const plan = planTrackTransition(base);
assert.deepEqual(crossfadeStart(plan, 180), { inSec: 14, fadeSec: 6 });
// Faster playback: wall clock is track time / rate.
assert.deepEqual(crossfadeStart(plan, 184, 2), { inSec: 5, fadeSec: 3 });
// Seek into the tail: fade what is left.
assert.deepEqual(crossfadeStart(plan, 197), { inSec: 0, fadeSec: 3 });
// Too little left: let the track end.
assert.equal(crossfadeStart(plan, 199.5), null);
assert.equal(crossfadeStart({ kind: 'none', reason: 'off' }, 199), null);

// Equal power: cos² + sin² = 1 everywhere, from full to silent.
const { fadeOut, fadeIn } = equalPowerCurves(64);
near(fadeOut[0], 1);
near(fadeIn[0], 0);
near(fadeOut[63], 0, 1e-6);
near(fadeIn[63], 1);
for (let i = 0; i < 64; i++) near(fadeOut[i] ** 2 + fadeIn[i] ** 2, 1, 1e-6);

console.log('transitions selfcheck: ok');
