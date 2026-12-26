import { clamp, ease, mix } from "./story";

/** The first ones make the wall of the hero; the rest join in the mixes. */
export const COVERS = [
  "gnx",
  "sos",
  "dark-side",
  "discovery",
  "demon-days",
  "slow-rush",
  "am",
  "graduation",
  "currents",
  "after-hours",
  "random-access",
  "blonde",
  "thriller",
  "future-nostalgia",
  "hit-me-hard",
  "renaissance",
  "utopia",
  "starboy",
  "in-utero",
  "damn",
  "channel-orange",
  "astroworld",
  "lonerism",
  "midnights",
  "bad",
  "master-of-puppets",
  "radical-optimism",
  "parachutes",
  "whole-lotta-red",
  "scorpion",
  "rodeo",
  "deadbeat",
  "2001",
  "favourite-worst",
];
const WALL = 17;
/** The song of the story, and the one AutoMix brings in after it. */
export const TOP = COVERS.indexOf("currents");
const NEXT = COVERS.indexOf("random-access");

interface Place {
  /** Center and side, in pixels. */
  x: number;
  y: number;
  size: number;
  /** 1 is the closest. */
  depth: number;
}

export interface View {
  width: number;
  height: number;
  upright: boolean;
  time: number;
  raw: number;
}

const golden = Math.PI * (3 - Math.sqrt(5));

/** Hero: a wall behind the violet, its columns drift past each other. */
function wall(i: number, { width, height, upright, time }: View): Place {
  const columns = upright ? 4 : 5;
  const size = upright ? width / 3 : Math.max(height / 3.1, width / 7.6);
  const step = size * 1.05;
  const column = i % columns;
  const drift = Math.sin(time * 0.16 + column * 1.9) * size * 0.32;
  return {
    x: width - (column + (upright ? 0 : 0.36)) * step,
    y: (upright ? height * 0.6 : size * 0.1) + Math.floor(i / columns) * step + (column % 2 ? -0.35 : 0) * size + drift,
    size: i < WALL ? size : 0,
    depth: 1,
  };
}

/** Under the lower edge, out of the way. */
const below = (i: number, { width, height }: View): Place => ({
  x: ((i * 0.618) % 1) * width,
  y: height * 1.35,
  size: i < WALL ? height * 0.2 : 0,
  depth: 0.5,
});

/** The middle line of the sound bars. */
export const barsLine = ({ height, upright }: View) => height * (upright ? 0.73 : height < 500 ? 0.78 : 0.74);

/** Voice: one song in the middle of its sound. */
function voice(i: number, view: View): Place {
  if (i !== TOP) return below(i, view);
  const { width, height, upright } = view;
  return { x: width / 2, y: barsLine(view), size: upright ? width * 0.34 : height * 0.27, depth: 1 };
}

/** AutoMix: the song that ends and the one that starts. */
function automix(i: number, view: View): Place {
  if (i !== TOP && i !== NEXT) return below(i, view);
  const { width, height, upright } = view;
  const edge = upright ? 0.17 : 0.13;
  return {
    x: width * (i === TOP ? edge : 1 - edge),
    y: barsLine(view),
    size: upright ? width * 0.25 : height * 0.21,
    depth: 1,
  };
}

/** Mixes: songs around a song, on a slowly turning globe. */
function globe(i: number, { width, height, upright, time, raw }: View): Place {
  // On a wide screen it stays clear of the text on the left.
  const x = width * (upright ? 0.5 : 0.745);
  const y = height * (upright ? 0.69 : 0.52);
  const radius = upright ? Math.min(width * 0.42, height * 0.23) : Math.min(width * 0.2, height * 0.4);
  const base = radius * 0.46;
  if (i === TOP) return { x, y, size: base * 1.5, depth: 0.62 };
  const order = i > TOP ? i - 1 : i;
  const up = 1 - ((order + 0.5) / (COVERS.length - 1)) * 2;
  const around = order * golden + time * 0.14 + raw * 1.3;
  const flat = Math.sqrt(1 - up * up);
  const near = Math.cos(around) * flat;
  const scale = 1 / (1.55 - near * 0.55);
  return {
    x: x + Math.sin(around) * flat * radius * 1.5 * scale,
    y: y + up * radius * 1.45 * scale,
    size: base * scale * 1.15,
    depth: (near + 1) / 2,
  };
}

/** The player on a drawn device: its size and where the record is in it, in its own pixels. */
export interface Shot {
  src: string;
  width: number;
  height: number;
  cover: { x: number; y: number; size: number };
}

export const PHONE: Shot = {
  src: "/screens/phone.webp",
  width: 430,
  height: 878,
  cover: { x: 36, y: 167, size: 358 },
};
export const COMPUTER: Shot = {
  src: "/screens/computer.webp",
  width: 1174,
  height: 682,
  cover: { x: 110, y: 40, size: 240 },
};

export interface Screen {
  x: number;
  y: number;
  width: number;
  /** Center and side of the record on it. */
  cover: { x: number; y: number; size: number };
}

/** Where a device goes when its record is at the height `line`. */
function screen({ width: own, cover }: Shot, middle: number, line: number, width: number): Screen {
  const scale = width / own;
  const x = middle - width / 2;
  const half = cover.size / 2;
  return {
    x,
    y: line - (cover.y + half) * scale,
    width,
    cover: { x: x + (cover.x + half) * scale, y: line, size: cover.size * scale },
  };
}

/** The phone and the computer of the last step. On a wide screen both stand on the lower edge. */
export function devices({ width, height, upright }: View): { phone: Screen; computer: Screen } {
  if (upright) {
    return {
      phone: screen(PHONE, width * 0.79, height * 0.3, Math.min(width * 0.34, height * 0.17)),
      computer: screen(COMPUTER, width * 0.5, height * 0.61, Math.min(width * 0.94, height * 0.4)),
    };
  }
  const line = height * (height < 500 ? 0.88 : 0.79);
  return {
    phone: screen(PHONE, width * 0.27, line, Math.min(width * 0.15, height * 0.25)),
    computer: screen(COMPUTER, width * 0.755, line, Math.min(width * 0.46, height * 0.82)),
  };
}

/** How far the song is on its way to the computer. */
export const handedOver = ({ raw }: View) => ease(clamp(raw - 3.95));

/** Its way. On an upright screen it goes down first, past the text on the left. */
export function wayOver(view: View, along: number) {
  const { phone, computer } = devices(view);
  return {
    x: mix(phone.cover.x, computer.cover.x, view.upright ? along * along : along),
    y: mix(phone.cover.y, computer.cover.y, along),
  };
}

/** Devices: one song goes from the phone to the computer. */
function handover(i: number, view: View): Place {
  const along = handedOver(view);
  const { phone, computer } = devices(view);
  const place = {
    ...wayOver(view, along),
    size: mix(phone.cover.size, computer.cover.size, along),
  };
  return { ...place, size: i === TOP ? place.size : place.size * 0.5, depth: i === TOP ? 1 : 0.5 };
}

const PLACES = [wall, voice, automix, globe, handover];

export function placeOf(i: number, progress: number, view: View): Place {
  const step = Math.min(Math.floor(progress), PLACES.length - 2);
  // They leave one after another.
  const share = ease(clamp((progress - step) * 1.4 - (Math.abs(i - TOP) / COVERS.length) * 0.55));
  const a = PLACES[step](i, view);
  if (!share) return a;
  const b = PLACES[step + 1](i, view);
  return {
    x: mix(a.x, b.x, share),
    y: mix(a.y, b.y, share),
    size: mix(a.size, b.size, share),
    depth: mix(a.depth, b.depth, share),
  };
}
