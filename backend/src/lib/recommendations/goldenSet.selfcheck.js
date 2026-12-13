// Guards the golden set: sampling limits, CSV round trip, and typos in hand-made labels.
// Run: cd backend && node src/lib/recommendations/goldenSet.selfcheck.js
import assert from "node:assert/strict";
import {
  hasSkitTitle,
  legacyRootOf,
  parseCsv,
  readGoldenLabels,
  sampleGolden,
  seededRandom,
  toCsv,
} from "./goldenSet.js";

assert.equal(legacyRootOf(["Hip-Hop", "Metal"]), "hip-hop");
assert.equal(legacyRootOf(["Something new"]), null);
assert.equal(legacyRootOf([]), null);

assert.ok(hasSkitTitle("DB Intro") && hasSkitTitle("Бустер (скит)") && hasSkitTitle("Skit"));
assert.ok(!hasSkitTitle("Скитания") && !hasSkitTitle("Introvert"));

// Big root, small root, skits: the size is reached, small roots get more than their share,
// nobody has more than two songs, and the same seed gives the same songs.
const songs = [
  ...Array.from({ length: 3000 }, (_, i) => ({ legacyRoot: "hip-hop", artist: i % 400 })),
  ...Array.from({ length: 100 }, (_, i) => ({ legacyRoot: "jazz", artist: 400 + (i % 50) })),
  ...Array.from({ length: 3 }, (_, i) => ({ legacyRoot: "reggae", artist: 450 + i })),
  ...Array.from({ length: 100 }, (_, i) => ({ legacyRoot: "pop", artist: 500 + i, skitCandidate: true })),
].map((s, i) => ({ skitCandidate: false, ...s, id: `s${i}`, artistIds: [`a${s.artist}`] }));
const sample = sampleGolden(songs, { random: seededRandom(7) });
const count = (test) => sample.filter(test).length;
assert.equal(sample.length, 250);
assert.equal(new Set(sample.map((s) => s.id)).size, 250);
assert.equal(count((s) => s.skitCandidate), 40);
assert.ok(count((s) => s.legacyRoot === "jazz") > 20);
assert.ok(count((s) => s.legacyRoot === "reggae") >= 1);
for (const { artistIds } of sample) {
  assert.ok(count((s) => s.artistIds[0] === artistIds[0]) <= 2);
}
assert.deepEqual(sampleGolden(songs, { random: seededRandom(7) }), sample);

// CSV: quotes, delimiters and line breaks survive; a semicolon file saved by Excel reads too.
const columns = ["id", "title", "root"];
const rows = [
  { id: "1", title: 'Say "hi", you; ok', root: "pop" },
  { id: "2", title: "two\nlines", root: "" },
];
assert.deepEqual(parseCsv(toCsv(columns, rows)), rows);
assert.deepEqual(parseCsv("id;title;root\r\n1;\"a;b, c\";pop\r\n"), [
  { id: "1", title: "a;b, c", root: "pop" },
]);

const label = (root, isSkit) => ({ id: "1", artist: "A", title: "T", root, isSkit });
assert.deepEqual(readGoldenLabels([label(" Pop ", "YES"), label("unknown", "")]), [
  { id: "1", root: "pop", isSkit: true },
  { id: "1", root: null, isSkit: null },
]);
assert.throws(() => readGoldenLabels([label("hiphop", "no")]), /unknown root/);
assert.throws(() => readGoldenLabels([label("pop", "maybe")]), /isSkit/);

const tree = new Map([["pop", { parent: null }], ["k-pop", { parent: "pop" }], ["trap", { parent: "hip-hop" }]]);
const styleOf = (style) => readGoldenLabels([{ ...label("pop", "no"), style }], tree)[0].style;
assert.equal(styleOf(" K-Pop "), "k-pop");
assert.equal(styleOf("none"), "none");
assert.equal(styleOf("unknown"), null);
assert.equal(styleOf(""), null);
assert.throws(() => styleOf("trap"), /not a style of pop/);

console.log("goldenSet selfcheck OK");
