// Run: node src/lib/recommendations/recommendV2.selfcheck.js (from backend/)
import assert from "node:assert/strict";
import {
  fitsContext,
  pickByShare,
  planContextMix,
  planDiscover,
  planGenreMix,
  rankByVibe,
  rootGroups,
  rotate,
} from "./recommendV2.js";

const unit = (values) => {
  const norm = Math.hypot(...values) || 1;
  return Float32Array.from(values, (v) => v / norm);
};
// Two sounds far apart: rap on the first axis, metal on the second.
const songs = (root, prefix, count, extra = {}) =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    title: `${prefix}${i}`,
    artists: [`${prefix}-artist${i}`],
    duration: 180,
    vec: unit(root === "hip-hop" ? [1, 0, i / 500] : [0, 1, i / 500]),
    root,
    style: null,
    confident: true,
    language: "en",
    kind: "song",
    axes: { energy: 0.5, valence: 0.5, aggression: 0.5, danceability: 0.5, acousticness: 0.1 },
    bpm: 120,
    camelot: "8A",
    ...extra,
  }));

const rap = songs("hip-hop", "r", 60);
const metal = songs("metal", "m", 60);
const skits = songs("hip-hop", "s", 5, { kind: "skit" });
const unsure = songs("hip-hop", "u", 5, { confident: false });
const catalog = [...rap, ...metal, ...skits, ...unsure];
const rootsOf = (list) => new Set(list.map((s) => s.root));

// A genre mix holds only its node; a node under minTracks gets none.
const genre = planGenreMix({ slug: "metal", minTracks: 25 }, catalog, { day: "1" });
assert.deepEqual([...rootsOf(genre.songs)], ["metal"]);
assert.equal(planGenreMix({ slug: "metal", minTracks: 100 }, catalog), null);
assert.ok(planGenreMix({ slug: "hip-hop" }, catalog).songs.every((s) => s.kind === "song" && s.confident));

// Few artists: two songs each would not make a mix, so a third is let in.
const few = songs("metal", "f", 40).map((s, i) => ({ ...s, artists: [`few${i % 5}`] }));
assert.equal(planGenreMix({ slug: "metal" }, few).songs.length, 15);

// Rotation keeps small pools whole and changes big ones by day.
assert.equal(rotate(rap, "a").length, 60);
const big = songs("metal", "b", 200);
assert.equal(rotate(big, "a").length, 140);
assert.notDeepEqual(rotate(big, "a").map((s) => s.id), rotate(big, "b").map((s) => s.id));

// Context rules: axes, excluded roots, roots-or-styles, vocals.
const context = { slug: "calm", axes: { energy: [0, 0.6] }, filters: { excludeRoots: ["metal"] } };
assert.ok(fitsContext(rap[0], context));
assert.ok(!fitsContext(metal[0], context));
assert.ok(!fitsContext({ ...rap[0], axes: {} }, context));
assert.ok(fitsContext(metal[0], { filters: { roots: ["pop"], styles: ["x"] } }) === false);
assert.ok(fitsContext({ ...metal[0], style: "x" }, { filters: { roots: ["pop"], styles: ["x"] } }));
assert.ok(!fitsContext(rap[0], { filters: { instrumentalOnly: true } }));
const calm = planContextMix(context, catalog);
assert.ok(calm.songs.every((s) => s.root === "hip-hop"));

// Ranking: each root of the seeds, hard filters, seeds left out; a weak root is silent.
const seeds = [...rap.slice(0, 6), ...metal.slice(0, 2)].map((song) => ({ song, w: 1 }));
const ranked = rankByVibe(seeds, catalog);
assert.deepEqual([...new Set(ranked.map((r) => r.root))].sort(), ["hip-hop", "metal"]);
assert.ok(ranked.every((r) => r.song.kind === "song" && r.song.confident));
assert.ok(ranked.every((r) => !seeds.some((s) => s.song.id === r.song.id)));
const weak = [...rap.slice(0, 20), metal[0]].map((song) => ({ song, w: 1 }));
assert.deepEqual(rootGroups(weak).map((g) => g.root), ["hip-hop"]);

const picked = pickByShare(ranked, rootGroups(seeds), { limit: 20 });
assert.equal(picked.length, 20);
assert.equal(picked.filter((r) => r.root === "metal").length, 5);

// Discover holds nothing the user knows, from both tastes.
const taste = [...rap.slice(0, 20), ...metal.slice(0, 10)].map((song) => ({ song, w: 1 }));
const known = new Set(taste.map((s) => s.song.id));
const found = planDiscover(taste, catalog, { known });
assert.ok(found.length >= 20 && found.length <= 30);
assert.ok(found.every((s) => !known.has(s.id) && s.kind === "song" && s.confident));
assert.equal(rootsOf(found).size, 2);
assert.equal(new Set(found.map((s) => s.id)).size, found.length);

console.log("recommendV2.selfcheck: ok");
