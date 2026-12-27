/**
 * The share card: readable colours for any cover, and the choice of lyric lines.
 * Run: node packages/shared/src/lib/shareCard.selfcheck.mjs
 */
import assert from "node:assert/strict";
import {
  CARD_BACKGROUNDS,
  cardColors,
  defaultLineRange,
  fitsCard,
  toggleLine,
} from "./shareCard.ts";

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

const accents = ["#000000", "#ffffff", "#0000ff", "#ffff00", "#7a3630", "#808080", "#f97350", null, "oops"];
for (const accent of accents) {
  for (const kind of ["song", "lyrics"]) {
    for (const background of CARD_BACKGROUNDS[kind]) {
      const c = cardColors(kind, accent, background);
      for (const key of ["top", "bottom", "card"]) assert.match(c[key], /^#[0-9a-f]{6}$/);
      assert.ok(contrast(c.card, c.text) >= 4.5, `${kind} ${accent}`);
      assert.notEqual(c.card, c.top);
      assert.equal(c.top === c.bottom, background !== "gradient");
    }
  }
}

// The four tones of the lyrics card are told apart on any cover.
for (const accent of accents) {
  const [rich, vivid, light, dark] = CARD_BACKGROUNDS.lyrics.map((b) =>
    luminance(cardColors("lyrics", accent, b).card),
  );
  assert.ok(dark < rich - 0.05 && rich < vivid - 0.1 && vivid < light - 0.1, `${accent}`);
}

// A muted accent makes a saturated card, a grey cover stays grey.
const spread = (hex) => {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(...rgb) - Math.min(...rgb);
};
assert.ok(spread(cardColors("lyrics", "#314668", "accent").card) > 120);
assert.ok(spread(cardColors("lyrics", "#808080", "accent").card) <= 2);

const short = ["one", "two", "three", "four"].map((text, time) => ({ text, time }));
assert.deepEqual(defaultLineRange(short, -1), { start: 0, end: 1 });
assert.deepEqual(defaultLineRange(short, 2), { start: 2, end: 3 });
assert.deepEqual(defaultLineRange(short, 3), { start: 3, end: 3 });

const long = [0, 1, 2].map((time) => ({ time, text: "word ".repeat(28).trim() }));
assert.equal(fitsCard(long, { start: 0, end: 0 }), true);
assert.equal(fitsCard(long, { start: 0, end: 1 }), false);
assert.deepEqual(defaultLineRange(long, 0), { start: 0, end: 0 });
assert.equal(toggleLine(long, { start: 0, end: 0 }, 1), null);

const two = { start: 1, end: 2 };
assert.deepEqual(toggleLine(short, two, 0), { start: 0, end: 2 });
assert.deepEqual(toggleLine(short, two, 3), { start: 1, end: 3 });
assert.deepEqual(toggleLine(short, two, 1), { start: 2, end: 2 });
assert.deepEqual(toggleLine(short, two, 2), { start: 1, end: 1 });
assert.deepEqual(toggleLine(short, { start: 0, end: 0 }, 0), { start: 0, end: 0 });
assert.deepEqual(toggleLine(short, { start: 0, end: 0 }, 3), { start: 3, end: 3 });

console.log("shareCard: ok");
