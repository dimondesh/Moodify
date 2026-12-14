// Run: cd backend && node src/lib/recommendations/artistPriors.selfcheck.js
import assert from "node:assert/strict";
import {
  answerDistribution,
  combinePriors,
  matchArtist,
  matchReleaseGroup,
  musicbrainzSource,
  plainName,
  plainTitle,
  topRoot,
  topStyle,
} from "./artistPriors.js";

const bySlug = new Map(
  [
    ["hip-hop", null],
    ["trap", "hip-hop"],
    ["cloud-rap", "hip-hop"],
    ["metal", null],
    ["grindcore", "metal"],
  ].map(([slug, parent]) => [slug, { slug, parent }]),
);

assert.equal(plainName("Beyoncé"), "beyonce");
assert.notEqual(plainName("$uicideboy$"), plainName("uicideboy"));
assert.equal(plainName("!!!"), "!!!");
assert.equal(plainTitle("AMEN (Deluxe Edition) [Remaster]"), plainTitle("Amen"));
assert.equal(plainTitle("(Intro)"), "intro");

const group = { title: "Amen", "artist-credit": [{ name: "Icegergert", artist: { id: "a" } }] };
assert.equal(matchReleaseGroup([group], "AMEN (Deluxe)", ["ICEGERGERT"]), group);
assert.equal(matchReleaseGroup([group], "AMEN", ["Someone"]), null);

const namesakes = [{ id: "1", name: "Ghost" }, { id: "2", name: "Ghost" }];
assert.equal(matchArtist(namesakes, "Ghost", new Set()), null);
assert.deepEqual(matchArtist(namesakes, "Ghost", new Set(["2"])), {
  artist: namesakes[1],
  confirmed: true,
});
assert.equal(matchArtist([namesakes[0]], "Ghost", new Set()).confirmed, false);
assert.equal(matchArtist([{ id: "1", name: "Ghostface" }], "Ghost", new Set()), null);

const toNode = (name) => ({ trap: "trap", rap: "hip-hop" })[name] ?? null;
const answer = { nodes: [{ slug: "trap", weight: 0.7 }, { slug: "cloud-rap", weight: 0.3 }] };
const gemini = (name) => ({ name, weights: answerDistribution(answer, bySlug) });
const prior = combinePriors(
  [gemini("a"), gemini("b"), musicbrainzSource([{ name: "trap", count: 3 }, { name: "russian", count: 5 }], toNode, true)],
  bySlug,
);
assert.equal(prior[0].slug, "hip-hop");
assert.equal(prior[0].confidence, 1);
assert.equal(topRoot(prior, bySlug), "hip-hop");
assert.equal(topStyle(prior, bySlug), "trap");
assert.deepEqual(prior.find((n) => n.slug === "cloud-rap").sources, ["a", "b"]);
assert.ok(!prior.some((n) => n.slug === "metal"));

// Nobody knows the artist: no prior rather than a guess.
const none = answerDistribution({ nodes: [{ slug: "unknown", weight: 1 }] }, bySlug);
assert.deepEqual(combinePriors([{ name: "a", weights: none }], bySlug), []);

console.log("artistPriors.selfcheck: ok");
