// Run: cd backend && node src/lib/recommendations/hubBuilder.selfcheck.js
import assert from "node:assert/strict";
import { hubFacets, hubPool, mixesInLanguage, rankHub } from "./hubBuilder.js";

const vec = (x, y) => {
  const n = Math.hypot(x, y) || 1;
  return Float32Array.from([x / n, y / n]);
};
const song = (id, extra = {}) => ({
  id: String(id),
  title: `t${id}`,
  albumId: `al${id}`,
  artists: [`ar${id}`],
  duration: 180,
  vec: vec(1, 0),
  root: "hip-hop",
  style: "trap",
  confident: true,
  language: "en",
  kind: "song",
  axes: { energy: 0.9 },
  playCount: 0,
  ...extra,
});

const catalog = [
  ...Array.from({ length: 30 }, (_, i) => song(i)),
  ...Array.from({ length: 12 }, (_, i) => song(100 + i, { style: "drill", language: "ru" })),
  song(200, { root: "rock", style: null }),
  song(201, { kind: "skit" }),
  // An album that is mostly rock does not stand in the hip-hop hub for its one rap song.
  song(300, { albumId: "mixed" }),
  song(301, { albumId: "mixed", root: "rock" }),
  song(302, { albumId: "mixed", root: "rock" }),
];
const genre = { kind: "genre", slug: "hip-hop" };

assert.equal(hubPool(catalog, genre).length, 43);
assert.equal(hubPool(catalog, genre, { style: "drill" }).length, 12);
assert.equal(hubPool(catalog, genre, { language: "en" }).length, 31);
assert.equal(hubPool(catalog, genre, { style: "drill", language: "en" }).length, 0);

const styles = [{ slug: "trap" }, { slug: "drill", minTracks: 10 }, { slug: "phonk" }];
const facets = hubFacets(catalog, genre, styles, { language: "ru" });
assert.deepEqual(facets.styles, [{ slug: "trap", trackCount: 0 }, { slug: "drill", trackCount: 12 }]);
assert.deepEqual(facets.languages, [{ code: "en", trackCount: 31 }, { code: "ru", trackCount: 12 }]);

// Ten German tracks, each lost on an album and an artist that are mostly rock: no chip.
const buried = Array.from({ length: 10 }, (_, i) => {
  const shared = { albumId: `b${i}`, artists: [`br${i}`] };
  return [
    song(400 + i, { ...shared, language: "de" }),
    ...[0, 1, 2].map((j) => song(`5${i}${j}`, { ...shared, root: "rock" })),
  ];
}).flat();
assert.deepEqual(hubFacets([...catalog, ...buried], genre).languages.map((l) => l.code), ["en", "ru"]);

const ranked = rankHub(catalog, hubPool(catalog, genre), { limit: 100 });
assert.equal(ranked.trackCount, 43);
assert.ok(!ranked.albumIds.includes("mixed"));
assert.ok(ranked.albumIds.includes("al0"));
assert.deepEqual(rankHub(catalog, []), { trackCount: 0, songIds: [], albumIds: [], artistIds: [] });

// At most three songs of one artist among the tracks.
const one = Array.from({ length: 8 }, (_, i) => song(i, { artists: ["same"] }));
assert.equal(rankHub(one, one).songIds.length, 3);

// Popularity decides between equally typical songs.
const popular = [song(1), song(2, { playCount: 100 }), song(3)];
assert.equal(rankHub(popular, popular).songIds[0], "2");

const context = { kind: "context", context: { axes: { energy: [0.8, 1] }, filters: { excludeRoots: ["rock"] } } };
assert.equal(hubPool(catalog, context).length, 43);

assert.deepEqual(
  mixesInLanguage([{ songs: ["100", "101", "0"] }, { songs: ["0", "1", "100"] }, { songs: [] }], catalog, "ru"),
  [{ songs: ["100", "101", "0"] }],
);

console.log("hubBuilder selfcheck passed");
