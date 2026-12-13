// Guards the song selection of genre / mood / personal mixes: no outliers, at most two
// songs per artist, no skits, and a short mix instead of one padded with random songs.
// Run: cd backend && node src/lib/playlists/mixSelection.selfcheck.js
import assert from "node:assert/strict";
import { MIX_SONG_COUNT, selectMixSongs } from "./mixSelection.js";

let nextId = 0;
const song = ({ artist, vibe = "rap", duration = 180, title, embedding } = {}) => {
  const id = `s${nextId++}`;
  const wobble = (nextId % 10) / 100;
  return {
    _id: id,
    title: title ?? id,
    artist: [].concat(artist ?? `artist-${id}`),
    duration,
    vibe,
    audioFeatures: {
      embedding:
        embedding !== undefined
          ? embedding
          : vibe === "rap"
            ? [1, wobble, 0.1]
            : [0.1, wobble, 1],
    },
  };
};
const many = (n, options) => Array.from({ length: n }, () => song(options));
const ids = (songs) => songs.map((s) => s._id);

// An outlier in the same genre never gets in, whichever song is the seed.
const rap = many(40);
const metal = many(3, { vibe: "metal" });
for (let i = 0; i < 50; i++) {
  const mix = selectMixSongs([...metal, ...rap]);
  assert.equal(mix.length, MIX_SONG_COUNT);
  assert.ok(mix.every((s) => s.vibe === "rap"));
  assert.equal(new Set(ids(mix)).size, mix.length);
}

// Few fitting songs: a shorter mix, not a padded one. Too few: no mix.
const short = selectMixSongs([...many(8), ...many(3, { vibe: "metal" })]);
assert.equal(short.length, 8);
assert.ok(short.every((s) => s.vibe === "rap"));
assert.equal(selectMixSongs([...many(4), ...many(4, { vibe: "metal" })]), null);
assert.equal(selectMixSongs([]), null);

// At most two songs per artist, featured artists and the seed included.
const crowd = [
  ...many(10, { artist: "star" }),
  ...many(10, { artist: ["guest", "star"] }),
  ...many(10),
];
for (let i = 0; i < 20; i++) {
  const mix = selectMixSongs(crowd);
  assert.ok(mix.filter((s) => s.artist.includes("star")).length <= 2);
}

// Tracks under 90 s and tracks without an embedding are out, as seeds too.
const skits = many(10, { duration: 89 });
const unembedded = many(5, { embedding: null });
const full = many(10, { duration: 90 });
const noSkits = selectMixSongs([...skits, ...unembedded, ...full]);
assert.deepEqual(ids(noSkits).sort(), ids(full).sort());

// The same song of the same artist on two releases is taken once; a namesake is fine.
const twice = [
  song({ artist: "a", title: "Song" }),
  song({ artist: "a", title: "song " }),
  song({ artist: "b", title: "Song" }),
  ...many(5),
];
assert.equal(selectMixSongs(twice).filter((s) => /^song\s*$/i.test(s.title)).length, 2);

// Personal mixes: the seed is one of the user's songs and goes first; excluded songs stay out.
const mine = [rap[3], rap[7]];
for (let i = 0; i < 20; i++) {
  const mix = selectMixSongs(rap, { seedIds: ids(mine), excludeIds: [rap[0]._id] });
  assert.ok(ids(mine).includes(mix[0]._id));
  assert.ok(!ids(mix).includes(rap[0]._id));
}
assert.equal(selectMixSongs(rap, { seedIds: ["unknown"] }), null);

// A user's only song is already in another mix: it is still the seed, the rest is new.
const used = rap.slice(0, 10);
const second = selectMixSongs(rap, { seedIds: [used[0]._id], excludeIds: ids(used) });
assert.equal(second[0]._id, used[0]._id);
assert.equal(second.filter((s) => used.includes(s)).length, 1);
assert.equal(
  selectMixSongs(rap, { seedIds: [used[0]._id, rap[20]._id], excludeIds: ids(used) })[0]._id,
  rap[20]._id,
);

// The seed changes between generations, unless there is no other.
for (let i = 0; i < 50; i++) {
  assert.notEqual(selectMixSongs(rap, { previousSeedId: rap[5]._id })[0]._id, rap[5]._id);
}
const only = { seedIds: [rap[5]._id], previousSeedId: rap[5]._id };
assert.equal(selectMixSongs(rap, only)[0]._id, rap[5]._id);

// Order: by similarity to the seed.
const near = song({ embedding: [1, 0.1, 0] });
const far = song({ embedding: [1, 0.5, 0] });
const seed = song({ embedding: [1, 0, 0] });
const ordered = selectMixSongs([far, near, seed, ...many(5)], { seedIds: [seed._id] });
assert.ok(ids(ordered).indexOf(near._id) < ids(ordered).indexOf(far._id));

console.log("mixSelection selfcheck: ok");
