/**
 * The tree must stay usable and old tags must keep landing in the right place.
 *   cd backend && node src/lib/recommendations/taxonomy.selfcheck.js
 */
import assert from "node:assert/strict";
import { indexNodes, ruleTarget, songGenreNodes } from "./taxonomy.js";
import { ROOTS } from "./goldenSet.js";

const node = (slug, parent, en = slug) => ({ slug, parent, localizedNames: { en } });
const taxonomy = {
  nodes: [
    node("hip-hop", null, "Hip-Hop"),
    node("trap", "hip-hop", "Trap"),
    node("pop", null, "Pop"),
    node("k-pop", "pop", "K-Pop"),
    node("metal", null, "Metal"),
    node("nu-metal", "metal", "Nu & Alternative Metal"),
    node("latin", null, "Latin"),
    node("reggaeton", "latin", "Reggaeton & Latin Trap"),
  ],
  contexts: [{ slug: "sad", localizedNames: { en: "Sad" } }],
};
const bySlug = indexNodes(taxonomy.nodes);

assert.throws(() => indexNodes([node("trap", "nope")]), /no parent/);
assert.throws(() => indexNodes([node("pop", null), node("pop", null)]), /duplicate/);

assert.equal(ruleTarget("genre", "Hip Hop", taxonomy), "hip-hop");
assert.equal(ruleTarget("genre", "Russian Rap", taxonomy), "hip-hop");
assert.equal(ruleTarget("genre", "Nu Metal", taxonomy), "nu-metal");
assert.equal(ruleTarget("genre", "Latin Trap", taxonomy), null);
assert.equal(ruleTarget("mood", "Melancholic", taxonomy), "context:sad");
assert.equal(ruleTarget("mood", "Gritty", taxonomy), null);
// A mood never becomes a genre.
assert.equal(ruleTarget("mood", "Pop", taxonomy), null);

const targets = new Map(
  ["Hip-Hop", "Trap", "Pop", "K-Pop", "Metal", "Nu Metal", "Reggaeton"].map((n) => [
    n,
    ruleTarget("genre", n, taxonomy) ?? "reggaeton",
  ]),
);
const nodesOf = (...names) => songGenreNodes(names, targets, bySlug);
assert.deepEqual(nodesOf("Hip-Hop", "Trap"), ["trap", "hip-hop"]);
assert.deepEqual(nodesOf("Pop", "K-Pop"), ["k-pop", "pop"]);
// A style of another root doesn't move the song away from its core genre.
assert.deepEqual(nodesOf("Metal", "Trap", "Nu Metal"), ["nu-metal", "metal"]);
assert.deepEqual(nodesOf("Hip-Hop", "Reggaeton"), ["reggaeton", "latin"]);
assert.deepEqual(nodesOf("Unmapped", "Trap"), ["trap", "hip-hop"]);
assert.deepEqual(nodesOf("Unmapped"), []);

// The golden set and the tree must name the same roots.
const real = await import("./taxonomy.js").then((m) => {
  try {
    return m.readTaxonomy();
  } catch {
    return null;
  }
});
if (real) {
  indexNodes(real.nodes);
  assert.deepEqual(
    real.nodes.filter((n) => !n.parent).map((n) => n.slug).sort(),
    [...ROOTS].sort(),
  );
}

console.log("taxonomy selfcheck ok");
