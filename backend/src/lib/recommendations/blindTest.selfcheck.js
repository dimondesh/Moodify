// node src/lib/recommendations/blindTest.selfcheck.js
import assert from "node:assert/strict";
import {
  buildBlindSet,
  centerVectors,
  knnAccuracy,
  nearestForListening,
  pickSources,
  samplePool,
} from "./blindTest.js";
import { seededRandom } from "./goldenSet.js";

const song = (id, root, artist, extra = {}) => ({
  id, root, artistIds: [artist], duration: 200, golden: true, ...extra,
});

// Centering removes the shared component that made every cosine look the same.
const centered = centerVectors(new Map([["a", [10, 1]], ["b", [10, -1]]]));
assert.deepEqual([...centered.values()], [[0, 1], [0, -1]]);

// Songs of the query's artist don't vote.
const songs = [
  song("q", "rock", "x"),
  song("same", "rock", "x"),
  song("m1", "metal", "y"),
  song("m2", "metal", "z"),
];
const vectors = new Map([["q", [1, 0]], ["same", [1, 0]], ["m1", [0.9, 0.1]], ["m2", [0.8, 0.2]]]);
assert.equal(knnAccuracy([songs[0]], songs, vectors, "root", 2).accuracy, 0);
assert.equal(knnAccuracy([songs[0]], [...songs, song("r", "rock", "w")], new Map([...vectors, ["r", [1, 0.01]]]), "root", 1).accuracy, 1);

// Listening neighbours: same root, not the source's artist, one per artist, no short tracks.
const pool = [
  song("s", "rock", "x"),
  song("own", "rock", "x"),
  song("a1", "rock", "a"),
  song("a2", "rock", "a"),
  song("short", "rock", "b", { duration: 30 }),
  song("other", "metal", "c"),
  song("d", "rock", "d"),
];
const flat = new Map(pool.map((s, i) => [s.id, [1, i / 100]]));
assert.deepEqual(nearestForListening(pool[0], pool, flat).map((s) => s.id), ["a1", "d"]);

// The key tells which model made which set, the items don't.
const other = new Map(pool.map((s, i) => [s.id, [1, -i]]));
const { items, key } = buildBlindSet([pool[0]], pool, { one: flat, two: other }, { random: seededRandom(1) });
assert.deepEqual([...key.s].sort(), ["one", "two"]);
assert.equal(items[0].sets.length, 2);
assert.ok(!JSON.stringify(items).includes('"one"'));

// Controls are always sources; no artist twice.
const big = Array.from({ length: 80 }, (_, i) => song(`h${i}`, "hip-hop", `h${i % 40}`));
const rocks = Array.from({ length: 30 }, (_, i) => song(`r${i}`, "rock", `r${i}`));
const control = song("c", "rock", "c", { control: true, golden: false });
const sources = pickSources([control, ...big, ...rocks], { count: 8, random: seededRandom(1) });
assert.equal(sources.length, 8);
assert.equal(sources[0].id, "c");
assert.equal(new Set(sources.flatMap((s) => s.artistIds)).size, 8);
assert.ok(sources.filter((s) => s.root === "hip-hop").length >= 4);

// The pool keeps the roots' shares.
const sampled = samplePool([...big, ...rocks], { size: 22, random: seededRandom(1) });
assert.equal(sampled.length, 22);
assert.equal(sampled.filter((s) => s.root === "rock").length, 6);

console.log("blindTest.selfcheck: ok");
