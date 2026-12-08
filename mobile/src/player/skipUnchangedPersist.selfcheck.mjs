// Guards: a playback position tick must not rewrite the persisted queue.
// Run: node mobile/src/player/skipUnchangedPersist.selfcheck.mjs
import assert from 'node:assert/strict';
import { skipUnchangedPersist } from './skipUnchangedPersist.ts';

const writes = [];
const { partialize, storage } = skipUnchangedPersist(
  (s) => ({ queue: s.queue.map((song) => ({ ...song })), volume: s.volume }),
  { getItem: () => null, setItem: (_, v) => writes.push(v), removeItem: () => {} },
);
const save = (state) => storage.setItem('k', { state: partialize(state), version: 0 });

const state = { queue: [{ id: 1 }], volume: 100, currentTime: 0 };
save(state);
save({ ...state, currentTime: 0.5 });
save({ ...state, currentTime: 1 });
assert.equal(writes.length, 1, 'position ticks are not written');

const next = { ...state, queue: [{ id: 2 }], currentTime: 1.5 };
save(next);
assert.equal(writes.length, 2, 'a new queue is written');
assert.equal(writes[1].state.queue[0].id, 2);

save({ ...next, volume: 50 });
assert.equal(writes.length, 3, 'a changed setting is written');

storage.removeItem('k');
save({ ...next, volume: 50 });
assert.equal(writes.length, 4, 'writes again after removal');
console.log('ok');
