/**
 * LRC parsing and the highlighted line.
 * Run: node packages/shared/src/lib/lyrics.selfcheck.mjs
 */
import assert from "node:assert/strict";
import { activeLyricIndex, parseLrc } from "./lyrics.ts";

const lines = parseLrc(
  "[ar:Someone]\n[00:12.50] second\r\n[00:05.123] first\n[00:20.00]\nplain text\n[01:02.00][01:30.00] chorus",
);
assert.deepEqual(lines, [
  { time: 5.123, text: "first" },
  { time: 12.5, text: "second" },
  { time: 62, text: "chorus" },
]);
assert.deepEqual(parseLrc(""), []);

assert.equal(activeLyricIndex(lines, 0), -1);
assert.equal(activeLyricIndex(lines, 5.123), 0);
assert.equal(activeLyricIndex(lines, 12.49), 0);
assert.equal(activeLyricIndex(lines, 12.5), 1);
assert.equal(activeLyricIndex(lines, 999), 2);
assert.equal(activeLyricIndex([], 3), -1);

console.log("lyrics selfcheck: ok");
