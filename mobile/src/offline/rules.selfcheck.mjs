// Guards the download rules (mobile phase 5): file names, which files a
// download needs, the Wi-Fi-only block and when a downloaded playlist is stale.
// Run from the repo root: node mobile/src/offline/rules.selfcheck.mjs  (Node >= 23.5)
import assert from 'node:assert/strict';

const { fileNameFor, imageUrls, planAssets, blockedBy, playlistChanged } = await import('./rules.ts');

const a = 'https://cdn.test/songs/audio/1.m4a';
assert.match(fileNameFor(a), /^[0-9a-f]{16}\.m4a$/);
assert.equal(fileNameFor(a), fileNameFor(a));
assert.notEqual(fileNameFor(a), fileNameFor('https://cdn.test/songs/audio/2.m4a'));
assert.match(fileNameFor('https://cdn.test/c.WEBP?v=2'), /\.webp$/);
assert.match(fileNameFor('https://cdn.test/noext'), /\.bin$/);

const images = [{ size: 64, url: 'https://cdn.test/c64.webp' }, { size: 300, url: '/relative.webp' }];
assert.deepEqual(imageUrls({ images }), ['https://cdn.test/c64.webp']);
assert.deepEqual(imageUrls(undefined), []);

const songs = [
  { _id: '1', audioUrl: a, instrumentalAudioUrl: 'https://cdn.test/i.m4a', images },
  { _id: '2', audioUrl: a, instrumentalAudioUrl: null },
];
const plan = planAssets({ images }, songs, () => true);
assert.deepEqual(plan.required, [a]);
assert.deepEqual(plan.optional, ['https://cdn.test/c64.webp', 'https://cdn.test/i.m4a']);
assert.deepEqual(planAssets({ images }, songs, () => false).optional, ['https://cdn.test/c64.webp']);

assert.equal(blockedBy({ offline: true, expensive: false, wifiOnly: false }), 'network');
assert.equal(blockedBy({ offline: false, expensive: true, wifiOnly: true }), 'wifi');
assert.equal(blockedBy({ offline: false, expensive: true, wifiOnly: false }), null);
assert.equal(blockedBy({ offline: false, expensive: false, wifiOnly: true }), null);

const stored = { updatedAt: '2026-01-02T00:00:00Z', songs: [{ _id: 'a' }, { _id: 'b' }] };
assert.equal(playlistChanged(stored, stored), false);
assert.equal(playlistChanged(stored, { ...stored, updatedAt: '2026-01-03T00:00:00Z' }), true);
assert.equal(playlistChanged(stored, { ...stored, songs: [{ _id: 'b' }, { _id: 'a' }] }), true);
assert.equal(playlistChanged(stored, { songs: stored.songs }), false);

console.log('rules.selfcheck: ok');
