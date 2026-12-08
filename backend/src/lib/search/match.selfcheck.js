/**
 * Assert search finds cross-alphabet spellings, typos, wrong layout and lyrics.
 * Run: node src/lib/search/match.selfcheck.js
 */
import assert from "node:assert/strict";
import {
  findLyricsLine,
  parseQuery,
  pickTop,
  rank,
  rankHits,
  swapLayout,
  toEntry,
  toLyricsEntry,
} from "./match.js";

const entries = [
  toEntry("morg", ["MORGENSHTERN"]),
  toEntry("oxxx", ["Oxxxymiron"]),
  toEntry("bbt", ["Big Baby Tape"]),
  toEntry("pirat", ["СЕРЕГА ПИРАТ"]),
  toEntry("song", ["Cadillac"], ["MORGENSHTERN", "Элджей"]),
  toEntry("love", ["Love"]),
  toEntry("live", ["Live"]),
];
const find = (q) => rank(parseQuery(q), entries);

assert.equal(find("моргенштерн")[0], "morg");
assert.equal(find("оксимирон")[0], "oxxx");
assert.equal(find("serega pirat")[0], "pirat");
assert.equal(find("bigbabytape")[0], "bbt");
assert.equal(find("биг бейби тейп")[0], "bbt", "by sound");
assert.equal(find("morgenshtren")[0], "morg", "swapped letters");
assert.deepEqual(find("моргенштерн кадиллак"), ["song"], "artist + title");
assert.deepEqual(find("love"), ["love"], "no typo noise next to exact hits");
assert.deepEqual(find("zzzz"), []);
assert.deepEqual(find("!!!"), []);
assert.equal(find(swapLayout("ьщкпутыреукт"))[0], "morg");
assert.equal(swapLayout("vjhutyinthy"), "моргенштерн");

const top = (q) =>
  pickTop([
    ["artist", rankHits(parseQuery(q), entries.slice(0, 4))],
    ["song", rankHits(parseQuery(q), entries.slice(4))],
  ]);
assert.deepEqual(top("моргенштерн"), { kind: "artist", id: "morg" });
assert.deepEqual(top("cadillac"), { kind: "song", id: "song" });
assert.equal(top("zzzz"), null);

const lyrics = toLyricsEntry(
  "[ti:x]\n[00:01.00]Эй, я флекшу налом\n[00:04.16]Но то, что в моих кроссовках",
);
const line = (q) => findLyricsLine(parseQuery(q), lyrics);
assert.equal(line("флекшу налом"), "Эй, я флекшу налом");
assert.equal(line("налом но то что"), "Эй, я флекшу налом", "spans two lines");
assert.equal(line("в моих кросс"), "Но то, что в моих кроссовках");
assert.equal(line("flekshu nalom"), "Эй, я флекшу налом");
assert.equal(line("лекшу налом"), null, "starts at a word boundary");

console.log("match.selfcheck: ok");
