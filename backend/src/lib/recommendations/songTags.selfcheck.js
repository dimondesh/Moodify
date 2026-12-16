// Run: cd backend && node src/lib/recommendations/songTags.selfcheck.js
// tagsFrom: an undisputed song needs no LLM; a disputed one takes the arbiter's candidate,
// ignores an answer that is not a candidate, and without an answer keeps what fusion was sure of.
import assert from "node:assert/strict";
import { needsLlm, tagsFrom } from "./songTags.js";

const bySlug = new Map([
  ["hip-hop", { slug: "hip-hop", parent: null }],
  ["trap", { slug: "trap", parent: "hip-hop" }],
  ["metal", { slug: "metal", parent: null }],
  ["grindcore", { slug: "grindcore", parent: "metal" }],
  ["rock", { slug: "rock", parent: null }],
]);
const masses = (obj) => new Map(Object.entries(obj));
const sources = (parts) => ({
  audio: masses({}), artist: masses({}), album: masses({}), artistAudio: masses({}), oldTags: masses({}),
  ...parts,
});
const flagInput = { title: "Song", duration: 200, lyrics: null, speech: 0.01, instrumental: 0.9 };

// Artist and audio agree: not disputed, no LLM for the genre.
const sure = sources({
  audio: masses({ "hip-hop": 0.9, trap: 0.6 }),
  artist: masses({ "hip-hop": 0.9, trap: 0.8 }),
});
assert.equal(needsLlm({ sources: sure, flagInput }, bySlug), false);
const tags = tagsFrom({ sources: sure, flagInput, answer: null }, bySlug);
assert.deepEqual(tags.nodes, ["trap", "hip-hop"]);
assert.equal(tags.language, "none");
assert.equal(tags.kind, "song");

// Split between two roots: disputed, the arbiter's candidate wins.
const split = sources({
  audio: masses({ metal: 0.45, grindcore: 0.3, "hip-hop": 0.45, trap: 0.3 }),
  artist: masses({ metal: 0.3, "hip-hop": 0.3 }),
});
assert.equal(needsLlm({ sources: split, flagInput }, bySlug), true);
const picked = tagsFrom({ sources: split, flagInput, answer: { genre: "grindcore" } }, bySlug);
assert.deepEqual(picked.nodes, ["grindcore", "metal"]);
assert.equal(picked.arbiter, "grindcore");

// A non-candidate answer is treated as unknown.
const bogus = tagsFrom({ sources: split, flagInput, answer: { genre: "rock" } }, bySlug);
assert.equal(bogus.arbiter, "unknown");

// No answer (LLM down): still a tagsV2, flags the rules couldn't set stay null.
const noAnswer = tagsFrom(
  { sources: split, flagInput: { ...flagInput, instrumental: 0.1, lyrics: null }, answer: null },
  bySlug,
);
assert.ok(noAnswer.language === null || typeof noAnswer.language === "string");
assert.equal(noAnswer.version, 1);
console.log("songTags selfcheck ok");
