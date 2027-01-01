// Run: node src/lib/recommendations/radio.selfcheck.js (from backend/)
import assert from "node:assert/strict";
import { artistSeeds, OWN_ARTIST_SONGS, planRadio, RADIO_SIZE } from "./radio.js";

const unit = (values) => {
  const norm = Math.hypot(...values) || 1;
  return Float32Array.from(values, (v) => v / norm);
};
const song = (id, artists, extra = {}) => ({
  id,
  title: id,
  artists,
  duration: 180,
  vec: unit([1, 0, (Number(id.replace(/\D/g, "")) || 0) / 300]),
  root: "hip-hop",
  style: null,
  confident: true,
  language: "en",
  kind: "song",
  axes: {},
  bpm: 120,
  camelot: "8A",
  playCount: 0,
  ...extra,
});
const many = (prefix, count, artistOf, extra) =>
  Array.from({ length: count }, (_, i) => song(`${prefix}${i}`, [artistOf(i)], extra));

const own = many("own", 10, () => "me");
const rap = many("r", 90, (i) => `a${i % 30}`); // three songs per artist
const metal = many("m", 40, (i) => `metal${i}`, { root: "metal", vec: unit([0, 1, 0]) });
const catalog = [...own, ...rap, ...metal];
const radioOf = (first, options, songs = catalog) =>
  planRadio({ seeds: [{ song: first, w: 1 }], first, artistIds: first.artists }, songs, options);
const countBy = (songs, artist) => songs.filter((s) => s.artists.includes(artist)).length;

{
  const radio = radioOf(own[0]);
  assert.equal(radio.length, RADIO_SIZE);
  assert.equal(radio[0], own[0], "opens with the song itself");
  assert.equal(new Set(radio.map((s) => s.id)).size, RADIO_SIZE, "no song twice");
  assert.equal(countBy(radio, "me"), OWN_ARTIST_SONGS);
  for (let i = 0; i < 30; i++) assert.ok(countBy(radio, `a${i}`) <= 2, "two songs per other artist");
  radio.forEach((s, i) => {
    if (i) assert.ok(!(countBy([s], "me") && countBy([radio[i - 1]], "me")), "own songs apart");
  });
  assert.ok(!radio.some((s) => s.root === "metal"), "another sound stays out");
}
{
  const radio = radioOf(own[0], { exclude: new Set(["own1", "r0", "r1"]) });
  assert.ok(!radio.some((s) => ["own1", "r0", "r1"].includes(s.id)), "rejected songs stay out");
}
{
  // A rare genre: topped up by sound, but only by what is really close.
  const rare = song("x1", ["rare"], { root: "folk", vec: unit([1, 0.2, 0]) });
  const radio = radioOf(rare);
  assert.equal(radio.length, RADIO_SIZE - (OWN_ARTIST_SONGS - 1) + 3);
  assert.ok(!radio.some((s) => s.root === "metal"));
  const alone = song("x2", ["alone"], { root: "folk", vec: unit([0, 0, -1]) });
  assert.deepEqual(radioOf(alone), [alone], "nothing close: shorter rather than off");
}
{
  // The same song as a single and on an album.
  const twin = song("twin", ["me"], { title: "own0" });
  assert.ok(!radioOf(own[0], {}, [...catalog, twin]).includes(twin));
}
{
  // A fresh upload without a vector opens the radio of its artist's other songs.
  const fresh = { ...song("fresh", ["me"]), vec: null, bpm: null, camelot: null };
  const radio = planRadio({ seeds: artistSeeds("me", catalog), first: fresh, artistIds: ["me"] }, catalog);
  assert.equal(radio[0], fresh);
  assert.equal(radio.length, RADIO_SIZE);
  assert.deepEqual(planRadio({ seeds: [], first: fresh, artistIds: ["me"] }, catalog), [fresh]);
}
{
  const guest = song("guest1", ["other", "me"], { playCount: 999 });
  const hit = song("hit1", ["me"], { playCount: 5 });
  assert.deepEqual(
    artistSeeds("me", [guest, hit]).map((s) => s.song.id),
    ["hit1", "guest1"],
    "the artist's own songs come before guest ones",
  );
}
console.log("radio.selfcheck: ok");
