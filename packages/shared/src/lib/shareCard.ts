/** The picture of a song or its lyrics to share: colours, and which lines fit on it. */
import type { LyricLine } from "./lyrics";

export type CardKind = "song" | "lyrics";
/** What is around the song's card, which stays the same; the tone of the lyrics card. */
export const CARD_BACKGROUNDS = {
  song: ["accent", "gradient", "dark"],
  lyrics: ["accent", "vivid", "light", "pale"],
} as const;
export type CardBackground = (typeof CARD_BACKGROUNDS)[CardKind][number];

export interface CardColors {
  /** Around the card, from top to bottom. */
  top: string;
  bottom: string;
  card: string;
  text: string;
  mutedText: string;
}

type Rgb = [number, number, number];

const DEFAULT_ACCENT = "#7b39ec";
const DARK = "#121212";

function parseHex(hex: string | null | undefined): Rgb {
  const value = /^#?([0-9a-f]{6})$/i.exec(hex ?? "")?.[1];
  const n = parseInt(value ?? DEFAULT_ACCENT.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (rgb: Rgb) =>
  `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

const mix = (from: Rgb, to: number, part: number) =>
  from.map((v) => v + (to - v) * part) as Rgb;

/** WCAG relative luminance, 0 to 1. */
function luminance(rgb: Rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Mixes in black or white in small steps until the luminance is in the range. */
function withLuminance(rgb: Rgb, min: number, max: number): Rgb {
  let result = rgb;
  while (luminance(result) < min) result = mix(result, 255, 0.05);
  while (luminance(result) > max) result = mix(result, 0, 0.05);
  return result;
}

/** How much of black is over the cover's colour behind the player and the lyrics page. */
const PAGE_SHADE = 0.55;

/** The cover's colour as on the lyrics page, or in one of three lighter tones. */
function lyricsCard(accent: Rgb, background: CardBackground): Rgb {
  if (background === "accent") return mix(accent, 0, PAGE_SHADE);
  // Brighter before it is whiter, or the colour washes out.
  let vivid = accent;
  while (luminance(vivid) < 0.22 && Math.max(...vivid) < 245 && Math.max(...vivid) > 0) {
    vivid = vivid.map((v) => Math.min(255, v * 1.04)) as Rgb;
  }
  const own = withLuminance(vivid, 0.22, 0.5);
  if (background === "vivid") return own;
  const pale = 0.75;
  return withLuminance(
    own,
    background === "pale" ? pale : (luminance(own) + pale) / 2,
    1,
  );
}

export function cardColors(
  kind: CardKind,
  accentHex: string | null | undefined,
  background: CardBackground,
): CardColors {
  const accent = parseHex(accentHex);
  if (kind === "lyrics") {
    const card = lyricsCard(accent, background);
    const page = background === "accent";
    // Around the page's look, the cover's colour itself, as around the song's card.
    const around = toHex(page ? withLuminance(accent, 0.05, 0.35) : mix(card, 0, 0.2));
    const text = page ? "#ffffff" : "#000000";
    return { top: around, bottom: around, card: toHex(card), text, mutedText: `${text}cc` };
  }
  const around = toHex(withLuminance(accent, 0.05, 0.2));
  return {
    top: background === "dark" ? DARK : around,
    bottom: background === "accent" ? around : DARK,
    card: toHex(mix(withLuminance(accent, 0, 0.2), 0, 0.72)),
    text: "#ffffff",
    mutedText: "#ffffffb3",
  };
}

/** What fits on the card at its font size; the card shrinks the text if the guess is off. */
export const CARD_TEXT_ROWS = 9;
const CHARS_PER_ROW = 20;

/** Rows the text takes when wrapped by words. */
function wrappedRows(text: string) {
  let rows = 1;
  let used = 0;
  for (const word of text.split(/\s+/)) {
    const needed = used ? used + 1 + word.length : word.length;
    if (needed <= CHARS_PER_ROW) {
      used = needed;
      continue;
    }
    if (used) rows++;
    rows += Math.ceil(word.length / CHARS_PER_ROW) - 1;
    used = word.length % CHARS_PER_ROW || CHARS_PER_ROW;
  }
  return rows;
}

/** Lines `start` to `end`, both included. */
export interface LineRange {
  start: number;
  end: number;
}

/** One line always fits, however long. */
export function fitsCard(lines: LyricLine[], { start, end }: LineRange) {
  if (start === end) return true;
  const rows = lines
    .slice(start, end + 1)
    .reduce((sum, line) => sum + wrappedRows(line.text), 0);
  return rows <= CARD_TEXT_ROWS;
}

/** The line being sung and the next one. */
export function defaultLineRange(
  lines: LyricLine[],
  active: number,
): LineRange {
  const start = Math.max(0, Math.min(active, lines.length - 1));
  const both = { start, end: start + 1 };
  return both.end < lines.length && fitsCard(lines, both)
    ? both
    : { start, end: start };
}

/**
 * A tap on a line. Lines on the card always go in a row: the neighbour of the
 * chosen ones joins them, any other starts over, a chosen one leaves together
 * with those after it (the first one, alone). null: no more fit.
 */
export function toggleLine(
  lines: LyricLine[],
  range: LineRange,
  index: number,
): LineRange | null {
  const { start, end } = range;
  if (index >= start && index <= end) {
    if (start === end) return range;
    return index === start
      ? { start: start + 1, end }
      : { start, end: index - 1 };
  }
  if (index !== start - 1 && index !== end + 1) {
    return { start: index, end: index };
  }
  const next = { start: Math.min(start, index), end: Math.max(end, index) };
  return fitsCard(lines, next) ? next : null;
}
