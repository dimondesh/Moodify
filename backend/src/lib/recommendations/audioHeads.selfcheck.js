/**
 * cd backend && node src/lib/recommendations/audioHeads.selfcheck.js
 *
 * Also compares with the Python outputs of train_heads.py when docs/ is there: the two
 * implementations must give the same features for the same vector.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { applyHeads, percentile } from "./audioHeads.js";

assert.equal(percentile(-1, [0, 1, 2]), 0);
assert.equal(percentile(9, [0, 1, 2]), 1);
assert.equal(percentile(0.5, [0, 1, 2]), 0.25);
assert.equal(percentile(1.5, [0, 1, 2]), 0.75);
assert.equal(percentile(1, [1, 1, 2]), 0);

const toy = {
  mean: [0, 0],
  nodes: [
    { slug: "rock", parent: null },
    { slug: "grunge", parent: "rock" },
    { slug: "pop", parent: null },
  ],
  lrWeight: 0.6,
  lr: { classes: ["grunge", "pop"], coef: [[5, 0], [0, 5]], intercept: [0, 0] },
  zeroShot: {
    temperature: 0.04,
    prompts: { rock: [[1, 0]], grunge: [[1, 0]], pop: [[0, 1]] },
    mean: { rock: 0, grunge: 0, pop: 0 },
  },
  axes: {
    energy: { ridge: { coef: [1, 0], intercept: 0 }, quantiles: [0, 1] },
    valence: {
      ridge: { coef: [0, 1], intercept: 0, quantiles: [0, 1] },
      zero: { direction: [0, 1], quantiles: [0, 1] },
      quantiles: [0, 2],
    },
  },
  speech: { coef: [0, 0], intercept: 0 },
  instrumental: { coef: [10, 0], intercept: 0 },
};

const rocky = applyHeads([2, 0], toy);
assert.equal(rocky.roots[0].slug, "rock");
assert.ok(rocky.roots[0].p > 0.98, "a root's probability includes its styles");
assert.ok(rocky.roots.every((r) => r.p >= 0.02));
assert.equal(rocky.axes.energy, 1);
assert.equal(rocky.axes.valence, 0);
assert.equal(rocky.speech, 0.5);
assert.ok(rocky.instrumental > 0.99);
assert.equal(applyHeads([0, 1], toy).axes.valence, 1);
assert.throws(() => applyHeads([1], toy), /heads expect 2/);

const PARITY = new URL("../../../../docs/recs-eval/phase2/heads-parity.json", import.meta.url);
if (fs.existsSync(PARITY)) {
  const heads = JSON.parse(fs.readFileSync(new URL("./heads.v2.json", import.meta.url), "utf8"));
  const cases = JSON.parse(fs.readFileSync(PARITY, "utf8"));
  const close = (a, b, label) => assert.ok(Math.abs(a - b) < 0.002, `${label}: ${a} vs ${b}`);
  for (const { id, emb, roots, topNode, axes, speech, instrumental } of cases) {
    const got = applyHeads(emb, heads);
    assert.equal(got.nodes[0].slug, topNode, id);
    for (const [slug, p] of Object.entries(roots)) {
      close(got.roots.find((r) => r.slug === slug)?.p ?? 0, p, `${id} ${slug}`);
    }
    for (const [name, value] of Object.entries(axes)) close(got.axes[name], value, `${id} ${name}`);
    close(got.speech, speech, `${id} speech`);
    close(got.instrumental, instrumental, `${id} instrumental`);
  }
  console.log(`parity with Python: ${cases.length} songs`);
}

console.log("audioHeads OK");
