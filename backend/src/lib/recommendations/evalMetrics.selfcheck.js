// Guards the recommendation metrics: every later phase is accepted by these numbers.
// Run: cd backend && node src/lib/recommendations/evalMetrics.selfcheck.js
import assert from "node:assert/strict";
import {
  accuracy,
  coherence,
  knnRoot,
  mixMetrics,
  normalize,
  precisionRecall,
  referenceRoots,
  summarizeMixes,
} from "./evalMetrics.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);

// A song without a true label is skipped, one without a prediction is a miss.
const pairs = [
  { expected: "rock", predicted: "rock" },
  { expected: "rock", predicted: "pop" },
  { expected: "jazz", predicted: null },
  { expected: null, predicted: "rock" },
];
near(accuracy(pairs).value, 1 / 3);
assert.equal(accuracy(pairs).n, 3);
assert.equal(accuracy([]).value, null);
near(accuracy([{ ...pairs[0], weight: 3 }, { ...pairs[1], weight: 1 }]).value, 0.75);

const pr = precisionRecall([
  { expected: true, predicted: true },
  { expected: true, predicted: false },
  { expected: false, predicted: true },
  { expected: false, predicted: true },
  { expected: null, predicted: true },
]);
near(pr.precision, 1 / 3);
near(pr.recall, 0.5);
assert.equal(precisionRecall([{ expected: false, predicted: false }]).precision, null);

// The artist's main root fixes a stray tag, a hand label beats it, a mixed artist is left alone.
const song = (id, artist, legacyRoot) => ({ id, artistIds: [artist], legacyRoot });
const catalog = [
  ...["a1", "a2", "a3", "a4"].map((id) => song(id, "A", "metal")),
  song("a5", "A", "hip-hop"),
  ...["b1", "b2", "b3"].map((id) => song(id, "B", "pop")),
  song("b4", "B", "rock"),
  song("b5", "B", "rock"),
  song("c1", "C", null),
];
const roots = referenceRoots(catalog, new Map([["a1", "punk-hardcore"]]));
assert.equal(roots.get("a5"), "metal");
assert.equal(roots.get("a1"), "punk-hardcore");
assert.equal(roots.get("b4"), "rock");
assert.equal(roots.get("c1"), null);

// Neighbours by the same artist don't vote.
const vec = (...v) => normalize(v);
const space = [
  { id: "q", artistIds: ["X"], vector: vec(1, 0) },
  { id: "x1", artistIds: ["X"], vector: vec(1, 0.01) },
  { id: "y1", artistIds: ["Y"], vector: vec(1, 0.1) },
  { id: "z1", artistIds: ["Z"], vector: vec(0, 1) },
];
const spaceRoots = new Map([["x1", "rock"], ["y1", "metal"], ["z1", "pop"]]);
assert.equal(knnRoot(space[0], space, spaceRoots, { k: 1 }), "metal");
assert.equal(knnRoot(space[0], space, spaceRoots, { k: 1, skipSameArtist: false }), "rock");
assert.equal(normalize([0, 0]), null);

near(coherence([vec(1, 0), vec(1, 0), vec(0, 1)]), 1 / 3);
assert.equal(coherence([vec(1, 0)]), null);

// 9 of 10 songs share the root: 10% outliers, still clean. 8 of 10 isn't.
const mix = (outliers) =>
  mixMetrics(
    Array.from({ length: 10 }, (_, i) => ({
      id: `s${i}`,
      root: i < outliers ? "pop" : "metal",
      vector: vec(1, 0),
      isSkit: i === 0,
    })),
  );
near(mix(1).outlierShare, 0.1);
assert.deepEqual(mix(2).outliers, ["s0", "s1"]);
assert.equal(mix(1).root, "metal");
const summary = summarizeMixes([mix(1), mix(2)]);
near(summary.cleanShare, 0.5);
near(summary.outlierShare, 0.15);
near(summary.coherence, 1);
assert.equal(summary.skits, 2);
assert.equal(mixMetrics([{ id: "s", root: null, vector: null, isSkit: false }]).outlierShare, null);

console.log("evalMetrics selfcheck OK");
