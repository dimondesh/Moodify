/** The picture of a song or its lyrics to share: colours, and which lines fit on it. */
import type { LyricLine } from "./lyrics";

export type CardKind = "song" | "lyrics";
/** What is around the song's card, which stays the same; the tone of the lyrics card. */
export const CARD_BACKGROUNDS = {
  song: ["accent", "gradient", "dark"],
  lyrics: ["accent", "vivid", "light", "dark"],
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

const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c: number) =>
  255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** Chroma and hue in OKLCH, where a hue stays itself at any lightness. */
function chromaAndHue(rgb: Rgb) {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { chroma: Math.hypot(x, y), hue: Math.atan2(y, x) };
}

function oklchToLinear(lightness: number, chroma: number, hue: number): Rgb {
  const x = chroma * Math.cos(hue);
  const y = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * x + 0.2158037573 * y) ** 3;
  const m = (lightness - 0.1055613458 * x - 0.0638541728 * y) ** 3;
  const s = (lightness - 0.0894841775 * x - 1.291485548 * y) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** Lightness and chroma of a colour; the hue is the cover's. */
type Tone = readonly [lightness: number, chroma: number];

/** Covers with less chroma than this are close to grey, and so are their cards. */
const GREY_CHROMA = 0.05;

/**
 * The accent is muted on purpose, for the backgrounds of the app, so a card takes
 * only its hue. As much chroma as the screen can show at this lightness.
 */
function toneOf(accent: Rgb, [lightness, maxChroma]: Tone) {
  const { chroma: own, hue } = chromaAndHue(accent);
  let chroma = maxChroma * Math.min(1, own / GREY_CHROMA);
  let rgb = oklchToLinear(lightness, chroma, hue);
  while (chroma > 0 && rgb.some((c) => c < 0 || c > 1)) {
    chroma = Math.max(0, chroma - 0.004);
    rgb = oklchToLinear(lightness, chroma, hue);
  }
  const hex = rgb.map((c) =>
    Math.round(fromLinear(Math.min(1, Math.max(0, c))))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${hex.join("")}`;
}

const DARK_CARD: Tone = [0.23, 0.06];
const RICH: Tone = [0.48, 0.15];

const LYRICS_TONES: Record<
  (typeof CARD_BACKGROUNDS)["lyrics"][number],
  { card: Tone; around: Tone; text: string }
> = {
  accent: { card: [0.5, 0.17], around: [0.29, 0.1], text: "#ffffff" },
  vivid: { card: [0.76, 0.17], around: [0.42, 0.13], text: "#000000" },
  light: { card: [0.91, 0.06], around: [0.72, 0.15], text: "#000000" },
  dark: { card: DARK_CARD, around: RICH, text: "#ffffff" },
};

export function cardColors(
  kind: CardKind,
  accentHex: string | null | undefined,
  background: CardBackground,
): CardColors {
  const accent = parseHex(accentHex);
  if (kind === "lyrics") {
    // The gradient is only around the song's card.
    const tones = LYRICS_TONES[background === "gradient" ? "accent" : background];
    const around = toneOf(accent, tones.around);
    return {
      top: around,
      bottom: around,
      card: toneOf(accent, tones.card),
      text: tones.text,
      mutedText: `${tones.text}cc`,
    };
  }
  const around = toneOf(accent, RICH);
  return {
    top: background === "dark" ? DARK : around,
    bottom: background === "accent" ? around : DARK,
    card: toneOf(accent, DARK_CARD),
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
