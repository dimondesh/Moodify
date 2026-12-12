/**
 * AutoMix (phase 7b): how to mix the current track into the next one like a
 * DJ, from the analyzer's data (SongMix, analyzer/mix.py). Pure logic, guarded
 * by automix.selfcheck.mjs; the engine plays the plan (Transition `automix` in
 * src/audio/types.ts) and the controller falls back to the 7a crossfade when
 * planAutoMix() says no.
 *
 * "Mix into the drop":
 * - The drop is the moment of the swap (`swapAt`): a phrase start in A's
 *   ending where A's body ends (its outro start; else the latest phrase that
 *   fits), and in B its drop, the first big energy jump in its opening (else
 *   where its body starts; a track that opens at full gets its swap pushed to
 *   its next phrase, so there are bars to mix with).
 * - Before it, B's last `bars` bars (4 or 8 where they fit) run under A,
 *   beat-matched; after it A stays for up to 4 more bars under B. Both tracks
 *   are heard together for 8-12 bars; the EQs make the room (blendFilters):
 *   never two bass lines, B opens highs → mids → bass, A leaves the other way.
 * - Tempo: the pair meets half way, like on two pitch faders (and Spotify).
 *   B starts at A's tempo (`rate`); from `rampFrom` both decks move together
 *   to the tempo between the two (A at `tailRate`, B at `meetRate`), reached
 *   on the drop and held while A's tail plays. Then B, alone, drifts back to
 *   its own over `returnSec`. Neither track is ever far from its own tempo
 *   while it leads, and the blend needn't be long. The stretcher makes low
 *   bass waver a little, so A's bass is cut a bar before the drop
 *   (`outBassAt`). A gap under SNAP_STRETCH just switches on the drop.
 * - The beat grids are followed bar by bar (`sync`): played tracks drift up to
 *   ~35 ms from a straight grid over a blend, so the engine keeps B on it.
 * - Keys never stop a beat-match (83% of random pairs "clash" on the Camelot
 *   wheel: almost everything became a short filter cut). Clashing pairs get a
 *   shorter blend where B shows only its highs and drums before the drop and
 *   A only its highs after it, so the two harmonies don't sound together.
 * - Reverb: A goes into a reverb before its own fader (engine), rising over
 *   the last bar of its tail (beat-matched) or of the build (`cut`), so it
 *   dissolves instead of stopping.
 * - What can't be beat-matched (no steady grid, other meter, tempos over
 *   MAX_STRETCH apart) gets a `filter` blend (`beatmatch: false`): A fades
 *   down through one filter while B rises through the complementary one at
 *   their own tempos, so only one kick is heard; A's dry signal is cut on B's
 *   drop and its reverb rings on.
 * - A track that opens at full has no bars to mix with before its drop; it is
 *   its first bar. How it comes in is up to A's ending (both as Spotify does):
 *   - at about B's tempo: an `overlap`, 2 bars in all (~3 s) with the bass
 *     swap in the middle, from B's first bar, both at full level. B opens
 *     through a filter before the swap, A closes through the same kind after
 *     it: high-passes when A ends by itself (it starts after A's last loud
 *     bar: only the last hits and their ring fall under B), low-passes when A
 *     plays at full to its very end;
 *   - tempos apart and A ends by itself: B simply starts on A's phrase end, at
 *     full, A's ring gone within a moment (`cut`);
 *   - anything else: B's swap is pushed to its next phrase, as above.
 * - Like Spotify, A is "shortened" to where the blend starts (`exitAt`): the
 *   player shows that as its duration and seeking stops before it. Only
 *   missing analysis falls back to the 7a crossfade setting.
 */

export type MixData = {
  duration: number;
  bpm: number;
  beatsPerBar: number;
  startBpm: number;
  startStable: boolean;
  endBpm: number;
  endStable: boolean;
  /** Share of the analyzer's free beat pass that lies on the grid (whole track). */
  gridAgreement?: number;
  downbeats: number[];
  phrases: number[];
  introEnd: number;
  outroStart: number;
  contentStart: number;
  contentEnd: number;
  /** Per bar (one per downbeat), 0..1 within the track. */
  energy?: number[];
  camelot: string | null;
};

/**
 * Tempo gap a pair may have to beat-match. Both decks share the way (see
 * "Tempo" above), B quiet and without its bass while it's furthest from its own.
 */
export const MAX_STRETCH = 0.3;
/** B's part of the way: half, and no further than this from its own tempo on the drop (it plays on alone from there). */
const MEET_SHARE = 0.5;
export const MAX_MEET = 0.1;
/** B drifts back to its own tempo this slowly (share per second), within these seconds. */
const RETURN_SLEW = 0.007;
const MIN_RETURN_SEC = 5;
const MAX_RETURN_SEC = 16;
/** A gap this small just switches on the drop (inaudible): no tempo ramp, the basses may swap early. */
export const SNAP_STRETCH = 0.02;
/**
 * How fast the tempo moves during the build (share per second): the build is
 * made long enough for TEMPO_SLEW; a pair that would need more than
 * MAX_TEMPO_SLEW isn't beat-matched. A 24% gap closed in 6 s sounded like the
 * track running away. Counted in seconds, not bars: rap is often detected at
 * double tempo, and its bars are half as long as they feel.
 */
const TEMPO_SLEW = 0.012;
const MAX_TEMPO_SLEW = 0.02;
/** A build lasts at least this long where it fits. */
const MIN_BUILD_SEC = 9;
/** Over this gap between the two, B's drop may move to a later phrase to make room for the ramp, and A's tail (far from its own tempo) is short. */
const BIG_STRETCH = 0.12;
const BIG_STRETCH_TAIL_SEC = 4;
/** What B plays before its drop counts as loud above this mean energy (→ 4 bars, not 8). */
const LOUD_PRE = 0.7;
/** A's tail after the drop, in its bars (the longest that fits its music and MAX_TAIL_SEC). */
const TAIL_BARS = 4;
const CLASH_TAIL_BARS = 2;
const MAX_TAIL_SEC = 10;
/** A counts as already quiet below this mean energy (over the build → plain fade; after the drop → no step down). */
const QUIET_OUT = 0.4;
/**
 * A grid the analyzer didn't call stable at this edge is still used when the
 * rest of the track agrees with it and its bars there are even (60% of them:
 * the strict check mostly failed on a beatless intro or a fade-out).
 */
const GRID_AGREEMENT = 0.7;
const GRID_EDGE_BARS = 24;
const GRID_REGULAR = 0.85;
/**
 * A straight line is taken for the grid when GRID_INLIERS of the downbeats
 * around lie within this of it: the analyzer's times are ±10 ms, and the first
 * bars of an intro without drums are often off by 100 ms and more.
 */
const GRID_FIT_SEC = 0.03;
const GRID_INLIERS = 0.75;
/** Bars on either side of the blend that the line is fitted to. */
const GRID_CONTEXT_BARS = 16;
/** `cut` (not beat-matched): A's dry signal stops this long after the drop (a click-free cut). */
export const REVERB_CUT_SEC = 0.03;
/**
 * A blend without beat-matching (clashing keys, tempos apart) brings the next
 * track in at once, often loud on the drop as the outgoing one is cut: its
 * deck starts this long earlier, silent, from that much earlier in the track,
 * so a slow start of the deck can't leave a hole on the drop.
 */
export const PREROLL_SEC = 0.5;
/**
 * Wet level of the reverb A goes into (engine: a medium room, its own
 * convolver, not the user's effect). The send is taken before A's fader: after
 * it, the reverb faded with A and was never heard.
 */
export const TAIL_REVERB_MIX = 0.35;
/** A `cut`: A's ring is gone this long after B's first beat, from this level. */
export const CUT_TAIL_SEC = 0.6;
export const CUT_TAIL_LEVEL = 0.6;
/** A's music is over (its last hit rings out) at most this many bars before its end, these bars below this energy. */
const RING_BARS = 3;
const RING_LEVEL = 0.35;
/** An `overlap` takes 1, 2 or 4 of A's bars either side of the bass swap: the fewest that last this long (one, up to 170 BPM). */
const OVERLAP_HALF_SEC = 1.4;
/** Tempos further apart than this get the longer blend (half of it, in half an overlap, stays within MAX_TEMPO_SLEW). */
const OVERLAP_STRETCH = 0.06;
/** The filters of an `overlap`, closed (Hz). */
const OVERLAP_LOWPASS_HZ = 220;
const OVERLAP_HIGHPASS_HZ = 4000;
/** Longest build, wall seconds. */
export const MAX_BLEND_SEC = 26;
/** B's level under A before the drop (its bass cut too). */
export const PRE_LEVEL = 0.7;
/** A is never cut before this share of it (or this many seconds). */
const MIN_EXIT_SHARE = 0.5;
const MIN_EXIT_SEC = 30;
/** B must play at least this long after its drop. */
const MIN_AFTER_SEC = 30;
/** B's drop is looked for in this share of it... */
const DROP_SEARCH_SHARE = 0.4;
/** ...and at most this many bars after its body starts (no skipping a whole first verse). */
const DROP_SEARCH_BARS = 8;
/** A drop: the 4 bars after are this much louder than the 4 before (energy 0..1)... */
const DROP_JUMP = 0.2;
/** ...and at least this loud. */
const DROP_LEVEL = 0.55;
/** What B plays before its drop counts as quiet below this mean energy (an 8-bar build). */
const QUIET_PRE = 0.35;
/** Filter blend (no beat-match): at most this many of B's bars before its drop; more over a quiet lead-in (no drums to clash). */
const FILTER_BARS = 2;
const FILTER_BARS_QUIET = 4;
/**
 * B gets at least this many bars of its own audio before the swap: one that
 * opens at full has its swap moved to its next phrase or half-phrase start
 * (at least PUSH_BARS in), so its opening can come in under A through a
 * filter instead of being cut in on its first bar.
 */
const MIN_LEAD_BARS = 4;
const PUSH_BARS = 4;
/** Filter blend: A filters out over at least this long, even when B has little lead-in (B then joins later). */
const MIN_FILTER_SEC = 7;
/** Filter blend: B rises to / A falls to these levels by the drop. */
export const FILTER_IN_LEVEL = 0.6;
export const FILTER_OUT_LEVEL = 0.75;
/**
 * A's level the moment B hits (the drop), then falling to silence over its
 * tail. Its bass is gone by then: at 0.5 it sounded switched off. Already
 * quiet after the drop (its own outro), it keeps its level.
 */
export const TAIL_LEVEL = 0.8;
export const CLASH_TAIL_LEVEL = 0.65;
/** B's level by the drop after an early / mid bass swap (its bass carries the mix by then). */
export const BASS_LEAD_LEVEL = 0.85;

/** `overlapLow` / `overlapHigh`: at full level, through a low- / high-pass in its half of the blend; `cut`: at once (A's ring goes within the blend). */
export type FadeOut = 'eq' | 'sweepHigh' | 'sweepLow' | 'fade' | 'overlapLow' | 'overlapHigh' | 'cut';
export type FadeIn = 'bass' | 'eq' | 'highpass' | 'lowpass' | 'overlapLow' | 'overlapHigh' | 'cut';
/**
 * Where in the build the basses swap (always on one of A's downbeats):
 * `early` a quarter in, `mid` halfway, `drop` on the drop.
 */
export type BassSwap = 'early' | 'mid' | 'drop';
/** What B's swap point is: an energy jump, where its body starts, pushed past an opening that starts at full, or that opening itself (`first`). */
export type DropKind = 'drop' | 'body' | 'pushed' | 'first';

/**
 * Where the basses swap, for the situation:
 * - on the drop when the build is short (< 4 bars), the keys clash (B's bass
 *   under A's harmony is the dissonance), B comes in through a high-pass (its
 *   bass is filtered until the drop anyway), or the tempo moves (`ramp`);
 * - B's swap is a real energy drop → mostly on it (the bass is the hit), sometimes mid-way;
 * - A already quiet → early or mid-way (B's bass carries the build, A's thin
 *   outro doesn't need its own);
 * - otherwise any of the three, by pair.
 */
export function pickBassSwap(o: {
  bars: number;
  key: KeyMatch;
  fadeIn: FadeIn;
  dropKind: DropKind;
  quietOut: boolean;
  ramp: boolean;
  seed: number;
}): BassSwap {
  if (o.ramp || o.bars < 4 || o.key === 'clash' || o.fadeIn === 'highpass') return 'drop';
  const seed = Math.floor(Math.abs(Math.floor(o.seed)) / 31);
  const pool: BassSwap[] =
    o.dropKind === 'drop'
      ? ['drop', 'drop', 'mid']
      : o.dropKind === 'pushed' || o.quietOut
        ? ['early', 'mid']
        : ['early', 'mid', 'drop'];
  return pool[seed % pool.length];
}

/**
 * How A leaves and B comes in, for the situation:
 * - not beat-matched → A's dry signal is cut on the drop into a reverb (a
 *   dry tail would clash) and the filters complement each other so only one
 *   kick is heard: A thins out through a high-pass while B rises through a
 *   low-pass (A's kick gone), or A goes muffled through a low-pass while B
 *   rises thin through a high-pass (B's kick filtered away), by pair;
 * - A already quiet over the build → a long plain fade, B by any entry;
 * - clashing keys → A leaves by EQ or high-pass and B comes in thin (high-pass)
 *   or by EQ: B's harmony stays out before the drop, A's after it;
 * - else A leaves by EQ, high-pass or low-pass, and B comes in by bass cut,
 *   EQ, high-pass or low-pass, picked independently by pair: every
 *   combination happens (B's bass is cut by its own high-pass pair whatever
 *   its entry).
 */
export function pickFades(o: {
  beatmatch: boolean;
  quietOut: boolean;
  clash?: boolean;
  seed: number;
}): { fadeOut: FadeOut; fadeIn: FadeIn } {
  const seed = Math.abs(Math.floor(o.seed));
  if (!o.beatmatch) {
    return seed % 2 ? { fadeOut: 'sweepLow', fadeIn: 'highpass' } : { fadeOut: 'sweepHigh', fadeIn: 'lowpass' };
  }
  const outs: FadeOut[] = o.clash ? ['eq', 'sweepHigh'] : ['eq', 'sweepHigh', 'sweepLow'];
  const ins: FadeIn[] = o.clash ? ['highpass', 'eq'] : ['bass', 'eq', 'highpass', 'lowpass'];
  return {
    fadeOut: o.quietOut && !o.clash ? 'fade' : outs[seed % outs.length],
    fadeIn: ins[Math.floor(seed / outs.length) % ins.length],
  };
}

export type KeyMatch = 'same' | 'close' | 'clash' | 'unknown';

export type AutoMixPlan = {
  kind: 'automix';
  /** A's time where the blend starts (its shortened duration). */
  exitAt: number;
  /** A's time where A is gone. */
  endAt: number;
  /** B's time it starts from. */
  inFrom: number;
  /** Seconds of A's media after `exitAt` before B's deck starts (a filter blend where B has less lead-in than A's filter-out). */
  inDelay: number;
  /** Seconds B's deck plays silent (from `inFrom`) before it's heard: PREROLL_SEC where there's room, else 0. */
  preroll: number;
  /** B's time of its drop (it lands on A's `exitAt + swapAt`). */
  dropAt: number;
  /** B's playback rate at the start of the build (pitch kept): A's tempo. */
  rate: number;
  /** B's rate on the drop, held while A's tail plays; then back to 1 over `returnSec`. */
  meetRate: number;
  returnSec: number;
  /** A's rate from the drop on: the tempo the two meet at (1 when not beat-matched). */
  tailRate: number;
  /** Where both decks start moving from A's tempo to the common one (A's media after the start); swapAt: they switch there. */
  rampFrom: number;
  /** [A's time, B's time] of every bar of the blend (empty when not beat-matched). */
  sync: [number, number][];
  /** A's tempo factor (1: A is never stretched; kept for the controller's glide). */
  outRate: number;
  /** B's level under A before the drop (lower on clashing keys). */
  inLevel: number;
  /** A's bars B plays under A before the drop (filter blend: 0). */
  bars: number;
  fadeOut: FadeOut;
  fadeIn: FadeIn;
  /** A's dry signal is cut on the drop (not beat-matched): its last bar goes into the reverb instead of a tail. */
  cut: boolean;
  /** Where A starts going into the reverb (A's media after the start): its last bar, up to the drop when `cut`, else of its tail. */
  reverbFrom: number;
  /** Blend length, seconds of A's media (wall seconds: wallTime). */
  length: number;
  /** The drop (A cut), seconds of A's media after the start. */
  swapAt: number;
  /** Where B's bass comes in, seconds of A's media after the start (≤ swapAt, on an A downbeat). */
  bassAt: number;
  /** Where A's bass goes: with B's, or a bar before the drop (tension, and the end of the tempo ramp). */
  outBassAt: number;
  bassSwap: BassSwap;
  /** A's level the moment B hits; it falls to silence over its tail. */
  tailLevel: number;
  /** Share of A sent into the tail reverb (lower on clashing keys). */
  reverbLevel: number;
  /** What B's swap point is (an energy drop, its body, or past a hot opening). */
  dropKind: DropKind;
  key: KeyMatch;
  /** B bars per A bar: 1, or 2 / 0.5 when one tempo was detected at half the other. */
  barRatio: number;
  /** False: a filter blend without tempo matching. */
  beatmatch: boolean;
  /** Set on a filter blend: why the pair couldn't be beat-matched. */
  why?: AutoMixRefusal['reason'];
};

export type AutoMixRefusal = {
  kind: 'none';
  reason: 'noData' | 'meter' | 'unstable' | 'tempo' | 'noRoom';
};

/** Camelot wheel: same key, ±1 step or the relative major/minor mix well. */
export function keyMatch(a: string | null | undefined, b: string | null | undefined): KeyMatch {
  const pa = /^(\d{1,2})([AB])$/i.exec(a ?? '');
  const pb = /^(\d{1,2})([AB])$/i.exec(b ?? '');
  if (!pa || !pb) return 'unknown';
  const na = Number(pa[1]);
  const nb = Number(pb[1]);
  const la = pa[2].toUpperCase();
  const lb = pb[2].toUpperCase();
  if (na === nb && la === lb) return 'same';
  if (na === nb) return 'close';
  const step = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  if (la === lb && step === 1) return 'close';
  return 'clash';
}

/** Index of the downbeat nearest `t`. */
function nearestIndex(downbeats: number[], t: number): number {
  let best = 0;
  for (let i = 1; i < downbeats.length; i++) {
    if (Math.abs(downbeats[i] - t) < Math.abs(downbeats[best] - t)) best = i;
  }
  return best;
}

/** Downbeat indices of the phrase starts (deduplicated, ascending). */
function phraseIndices(mix: MixData): number[] {
  const out = new Set<number>();
  for (const p of mix.phrases) out.add(nearestIndex(mix.downbeats, p));
  return [...out].sort((x, y) => x - y);
}

function firstIndex(m: MixData): number {
  const i = m.downbeats.findIndex((t) => t >= m.contentStart - 0.05);
  return i < 0 ? 0 : i;
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
}

/**
 * B's swap point (a downbeat index): the earliest phrase or half-phrase start
 * in its opening (up to 8 bars into its body) where the music jumps in
 * energy; else where its body starts (its first downbeat when it opens at
 * full: then B drops from its start on A's phrase).
 */
export function dropPoint(b: MixData, minLead = MIN_LEAD_BARS): { i: number; kind: DropKind } {
  const first = firstIndex(b);
  const found = findDrop(b, first);
  if (found.i - first >= minLead) return found;
  const push = Math.max(PUSH_BARS, minLead);
  const starts = new Set<number>([first + push]);
  for (const p of phraseIndices(b)) {
    starts.add(p);
    starts.add(p + 4);
  }
  const i = [...starts].sort((x, y) => x - y).find((x) => x >= first + push)!;
  return { i: Math.min(i, b.downbeats.length - 1), kind: 'pushed' };
}

export function dropIndex(b: MixData): number {
  return dropPoint(b).i;
}

function findDrop(b: MixData, first: number): { i: number; kind: DropKind } {
  const body = Math.max(first, nearestIndex(b.downbeats, b.introEnd));
  const e = b.energy;
  if (!e || e.length < b.downbeats.length - 1) return { i: body, kind: 'body' };
  const limit = Math.min(
    b.duration * DROP_SEARCH_SHARE,
    b.downbeats[Math.min(b.downbeats.length - 1, body + DROP_SEARCH_BARS)],
  );
  const starts = new Set<number>();
  for (const p of phraseIndices(b)) {
    starts.add(p);
    starts.add(p + 4);
  }
  let best: { i: number; jump: number } | null = null;
  for (const i of [...starts].sort((x, y) => x - y)) {
    if (i <= first || i >= e.length - 4 || b.downbeats[i] > limit) continue;
    const before = mean(e.slice(Math.max(first, i - 4), i));
    const after = mean(e.slice(i, i + 4));
    const jump = after - before;
    if (after >= DROP_LEVEL && jump >= DROP_JUMP) return { i, kind: 'drop' };
    if (after >= DROP_LEVEL && jump > 0.1 && (!best || jump > best.jump)) best = { i, jump };
  }
  return best ? { i: best.i, kind: 'drop' } : { i: body, kind: 'body' };
}

/**
 * The phrase in A's ending where the drop lands, for a build of `pre` A-bars
 * before it and a release of one beat after: the first one from the outro on,
 * else the latest that still fits before A's music ends. The blend never
 * starts in A's first half.
 */
function swapIndex(a: MixData, pre: number): number | null {
  const d = a.downbeats;
  const minExit = Math.max(MIN_EXIT_SEC, a.duration * MIN_EXIT_SHARE);
  const fits = phraseIndices(a).filter((i) => {
    if (i - pre < 0 || i + 1 >= d.length || d[i - pre] < minExit) return false;
    return d[i] <= a.contentEnd - 0.2;
  });
  if (fits.length === 0) return null;
  const tolerance = d.length > 1 ? (d[d.length - 1] - d[0]) / (d.length - 1) / 4 : 0.5;
  return fits.find((i) => d[i] >= a.outroStart - tolerance) ?? fits[fits.length - 1];
}

/** Whether B opens at full: its first bars are its drop (nothing quieter before it). */
function opensAtFull(b: MixData): boolean {
  const first = firstIndex(b);
  if (!b.energy || b.energy.length < first + 4) return false;
  return findDrop(b, first).i - first < MIN_LEAD_BARS && mean(b.energy.slice(first, first + 4)) >= DROP_LEVEL;
}

/**
 * The downbeat after A's last loud bar when A ends by itself (its last hits
 * ring out from there). Null: A fades, or plays at full to its very end.
 */
function ringOut(a: MixData): number | null {
  const d = a.downbeats;
  const e = a.energy;
  if (!e || e.length < d.length - 1) return null;
  let last = Math.min(e.length, d.length) - 1;
  while (last > 0 && e[last] < DROP_LEVEL) last--;
  const i = last + 1;
  if (i < 4 || i >= d.length || mean(e.slice(i - 4, i)) < DROP_LEVEL) return null;
  const bar = d[i] - d[i - 1];
  const ring = e.slice(i).filter((_, n) => d[i + n] < a.contentEnd - bar / 4);
  if (ring.length === 0 || ring.length > RING_BARS || Math.max(...ring) > RING_LEVEL) return null;
  return i;
}

/**
 * The bar of A an `overlap` of `bars` starts on: the latest phrase or
 * half-phrase start that leaves room for it, if A is at full from there on.
 */
function overlapStart(a: MixData, bars: number): number | null {
  const d = a.downbeats;
  if (!a.energy) return null;
  const starts = new Set(phraseIndices(a).flatMap((i) => [i, i + 4]));
  const i = [...starts].sort((x, y) => y - x).find((x) => x + bars < d.length && d[x + bars] <= a.contentEnd + 0.1);
  if (i === undefined || mean(a.energy.slice(i)) < DROP_LEVEL || Math.min(...a.energy.slice(i, i + bars)) < RING_LEVEL) return null;
  // Near A's end: no more than half a phrase of it is dropped.
  return a.contentEnd - d[i + bars] <= (4 * (d[i + bars] - d[i])) / bars + 0.1 ? i : null;
}

/** Whether a track's beat grid can be trusted where the blend runs. */
function gridOk(m: MixData, edge: 'start' | 'end'): boolean {
  if (edge === 'start' ? m.startStable : m.endStable) return true;
  if ((m.gridAgreement ?? 0) < GRID_AGREEMENT) return false;
  const all = m.downbeats.slice(1).map((t, i) => t - m.downbeats[i]);
  const bars = edge === 'start' ? all.slice(0, GRID_EDGE_BARS) : all.slice(-GRID_EDGE_BARS);
  const median = [...bars].sort((x, y) => x - y)[bars.length >> 1];
  return bars.filter((x) => Math.abs(x / median - 1) < 0.05).length >= GRID_REGULAR * bars.length;
}

/** Whether the pair can be beat-matched, and B bars per A bar. */
function matchable(a: MixData, b: MixData): { k: number; stretch: number } | AutoMixRefusal {
  if (a.beatsPerBar !== b.beatsPerBar) return { kind: 'none', reason: 'meter' };
  if (!gridOk(a, 'end') || !gridOk(b, 'start')) return { kind: 'none', reason: 'unstable' };
  const tempoA = a.endBpm || a.bpm;
  const tempoB = b.startBpm || b.bpm;
  if (!(tempoA > 0 && tempoB > 0)) return { kind: 'none', reason: 'noData' };
  // m: B's tempo as heard against A's (B at half A's tempo → m = 2); its bars
  // are then m times longer, so k = 1 / m B-bars per A-bar.
  const m = [1, 2, 0.5].reduce((best, x) =>
    Math.abs(Math.log((tempoB * x) / tempoA)) < Math.abs(Math.log((tempoB * best) / tempoA)) ? x : best,
  );
  const ratio = tempoA / (tempoB * m);
  if (!stretchOk(ratio)) return { kind: 'none', reason: 'tempo' };
  return { k: 1 / m, stretch: Math.abs(ratio - 1) };
}

/** B's rate `ratio` against A's tempo, or A's against B's, within MAX_STRETCH (with a little slack for detection). */
function stretchOk(ratio: number): boolean {
  return Math.abs(Math.log(ratio)) <= Math.log(1 + MAX_STRETCH) + 0.01;
}

/**
 * Where a pair meets for B's rate `ratio` against A's tempo: B goes its share
 * of the way (none for a tiny gap: it switches on the drop), A the rest.
 */
function meet(ratio: number): { tailRate: number; meetRate: number; outgoing: number } {
  const gap = Math.log(ratio);
  const part =
    Math.abs(ratio - 1) > SNAP_STRETCH ? Math.sign(gap) * Math.min(Math.abs(gap) * MEET_SHARE, Math.log(1 + MAX_MEET)) : 0;
  const tailRate = Math.exp(part - gap);
  return { tailRate, meetRate: Math.exp(part), outgoing: Math.abs(tailRate - 1) };
}

/**
 * Build length in A bars (4 or 8), for the situation; shorter ones are tried
 * when it doesn't fit:
 * - clashing keys or tempos far apart (> 12%) → 4 (the tempo ramp makes it longer, see TEMPO_SLEW);
 * - B's lead-in quiet (an intro with little going on) → 8; loud → 4;
 * - in between, or no energy data → 4 or 8, by pair.
 */
export function pickBars(o: { lead: number | null; stretch: number; clash?: boolean; seed: number }): 4 | 8 {
  if (o.clash || o.stretch > BIG_STRETCH) return 4;
  if (o.lead !== null && o.lead < QUIET_PRE) return 8;
  if (o.lead !== null && o.lead > LOUD_PRE) return 4;
  return Math.floor(Math.abs(Math.floor(o.seed)) / 97) % 2 ? 8 : 4;
}

function median(xs: number[]): number {
  return [...xs].sort((x, y) => x - y)[xs.length >> 1];
}

/**
 * Bar starts of `m` around the indices `from`..`to`, by (fractional) index: on
 * the straight line most downbeats keep to (stray ones don't bend it), else,
 * for a track that really drifts, each averaged with its neighbours.
 */
function barTimes(m: MixData, from: number, to: number): (i: number) => number {
  const d = m.downbeats;
  const lo = Math.max(0, Math.floor(from) - GRID_CONTEXT_BARS);
  const hi = Math.min(d.length - 1, Math.ceil(to) + GRID_CONTEXT_BARS);
  const index = Array.from({ length: hi - lo + 1 }, (_, n) => lo + n);
  const half = index.length >> 1;
  if (half > 1) {
    // Theil-Sen over half the window: medians, so outliers don't count.
    const slope = median(index.slice(0, index.length - half).map((i) => (d[i + half] - d[i]) / half));
    const base = median(index.map((i) => d[i] - slope * i));
    const on = index.filter((i) => Math.abs(d[i] - base - slope * i) <= GRID_FIT_SEC);
    if (on.length >= GRID_INLIERS * index.length) {
      // Least squares over the ones on it: their jitter averages out.
      const im = mean(on);
      const tm = mean(on.map((i) => d[i]));
      const fit = mean(on.map((i) => (i - im) * (d[i] - tm))) / mean(on.map((i) => (i - im) ** 2));
      return (i) => tm + fit * (i - im);
    }
  }
  const smooth = (i: number) => (i > 0 && i < d.length - 1 ? (d[i - 1] + 2 * d[i] + d[i + 1]) / 4 : d[i]);
  return (i) => {
    const i0 = Math.min(Math.floor(i), d.length - 1);
    const i1 = Math.min(i0 + 1, d.length - 1);
    return smooth(i0) + (smooth(i1) - smooth(i0)) * (i - i0);
  };
}

/**
 * Wall seconds after a blend's start at which A reaches `media` seconds after
 * `exitAt`: A plays at 1 until `rampFrom`, moves linearly (in wall time) to
 * `tailRate` by `swapAt` and stays there.
 */
export function wallTime(
  t: { rampFrom: number; swapAt: number; tailRate: number },
  media: number,
): number {
  if (media <= t.rampFrom) return media;
  const span = t.swapAt - t.rampFrom;
  const wall = (2 * span) / (1 + t.tailRate);
  if (media >= t.swapAt) return t.rampFrom + wall + (media - t.swapAt) / t.tailRate;
  // x + slope·x²/2 = media since the ramp started
  const slope = (t.tailRate - 1) / wall;
  const y = media - t.rampFrom;
  return t.rampFrom + (2 * y) / (1 + Math.sqrt(1 + 2 * slope * y));
}

/** A's rate `wall` seconds after the blend's start (see wallTime). */
export function outgoingRate(
  t: { rampFrom: number; swapAt: number; tailRate: number },
  wall: number,
): number {
  const end = wallTime(t, t.swapAt);
  if (wall >= end) return t.tailRate;
  if (wall <= t.rampFrom) return 1;
  return 1 + ((t.tailRate - 1) * (wall - t.rampFrom)) / (end - t.rampFrom);
}

/** B's time that belongs to A's time `a` on the bar map (linear between bars, extended past its ends). */
export function syncedPosition(sync: [number, number][], a: number): number {
  let n = 1;
  while (n < sync.length - 1 && a > sync[n][0]) n++;
  const [a0, b0] = sync[n - 1];
  const [a1, b1] = sync[n];
  return b0 + ((b1 - b0) * (a - a0)) / (a1 - a0);
}

/** Never in A's first part, and B must play on after it. */
function roomFor(a: MixData, exitAt: number, b: MixData, from: number): boolean {
  return exitAt >= Math.max(MIN_EXIT_SEC, a.duration * MIN_EXIT_SHARE) && b.duration - from >= MIN_AFTER_SEC;
}

/** `cut`: A has ended, B starts at full on the beat A's phrase ends on (a pickup before its first bar runs into it). */
function cutIn(a: MixData, b: MixData, key: KeyMatch): AutoMixPlan | null {
  const ring = ringOut(a);
  if (ring === null) return null;
  const d = a.downbeats;
  const i = ring + 1 < d.length && d[ring + 1] <= a.contentEnd && phraseIndices(a).includes(ring + 1) ? ring + 1 : ring;
  const dropB = b.downbeats[firstIndex(b)];
  const bar = (60 / (b.startBpm || b.bpm)) * b.beatsPerBar;
  const inFrom = dropB - b.contentStart <= bar ? Math.min(b.contentStart, dropB) : dropB;
  const swapAt = dropB - inFrom;
  const exitAt = a.downbeats[i] - swapAt;
  if (!roomFor(a, exitAt, b, dropB)) return null;
  const length = Math.min(swapAt + CUT_TAIL_SEC, a.duration - exitAt);
  if (length - swapAt < 0.05) return null;
  return {
    kind: 'automix',
    exitAt,
    endAt: exitAt + length,
    inFrom,
    dropAt: dropB,
    inDelay: 0,
    preroll: 0,
    inLevel: 1,
    rate: 1,
    outRate: 1,
    tailRate: 1,
    meetRate: 1,
    returnSec: 0,
    rampFrom: swapAt,
    sync: [],
    bars: 0,
    fadeOut: 'cut',
    fadeIn: 'cut',
    cut: true,
    reverbFrom: length,
    length,
    swapAt,
    // Open before its first kick.
    bassAt: -0.1,
    outBassAt: swapAt,
    bassSwap: 'drop',
    tailLevel: CUT_TAIL_LEVEL,
    reverbLevel: 0,
    dropKind: 'first',
    key,
    barRatio: 1,
    beatmatch: false,
  };
}

/**
 * `overlap`: B from its first bar over A's last ones, the basses swapping in
 * the middle. Keys don't matter: one of the two is always muffled.
 */
function overlap(a: MixData, b: MixData, key: KeyMatch, match: { k: number; stretch: number }): AutoMixPlan | null {
  const { k } = match;
  if (match.stretch > OVERLAP_STRETCH) return null;
  const aBar = (60 / (a.endBpm || a.bpm)) * a.beatsPerBar;
  const half = [1, 2, 4].find((n) => n * aBar >= OVERLAP_HALF_SEC && Number.isInteger(n * k));
  if (!half) return null;
  // Over A's last hits and their ring, else as late in A as it fits.
  const ring = ringOut(a);
  const i = ring !== null ? Math.min(ring, a.downbeats.length - 1 - 2 * half) : overlapStart(a, 2 * half);
  const first = firstIndex(b);
  if (i === null || i < 0 || first + 2 * half * k >= b.downbeats.length) return null;
  const timeA = barTimes(a, i, i + 2 * half);
  const timeB = barTimes(b, first, first + 2 * half * k);
  const exitAt = timeA(i);
  const inFrom = Math.max(0, timeB(first));
  const swapAt = timeA(i + half) - exitAt;
  const dropAt = timeB(first + half * k);
  if (!roomFor(a, exitAt, b, dropAt)) return null;
  const ratio = (dropAt - inFrom) / swapAt;
  if (Math.abs(ratio - 1) > OVERLAP_STRETCH + 0.01) return null;
  const ramp = Math.abs(ratio - 1) > SNAP_STRETCH;
  const { tailRate, meetRate } = meet(ratio);
  const length = Math.min(timeA(i + 2 * half), a.duration) - exitAt;
  return {
    kind: 'automix',
    exitAt,
    endAt: exitAt + length,
    inFrom,
    dropAt,
    inDelay: 0,
    preroll: 0,
    inLevel: 1,
    rate: ratio,
    outRate: 1,
    tailRate,
    meetRate,
    returnSec: ramp ? Math.min(MAX_RETURN_SEC, Math.max(MIN_RETURN_SEC, Math.abs(meetRate - 1) / RETURN_SLEW)) : 0,
    rampFrom: ramp ? 0 : swapAt,
    sync: Array.from({ length: 2 * half + 1 }, (_, n): [number, number] => [timeA(i + n), timeB(first + n * k)]),
    bars: half,
    fadeOut: ring !== null ? 'overlapHigh' : 'overlapLow',
    fadeIn: ring !== null ? 'overlapHigh' : 'overlapLow',
    cut: false,
    reverbFrom: length,
    length,
    swapAt,
    bassAt: swapAt,
    outBassAt: swapAt,
    bassSwap: 'drop',
    tailLevel: 1,
    reverbLevel: 0,
    dropKind: 'first',
    key,
    barRatio: k,
    beatmatch: true,
  };
}

/**
 * `aRate` / `bRate`: the user's speed setting must be 1 (AutoMix changes the
 * rate itself); the controller doesn't ask otherwise.
 */
export function planAutoMix(
  a: MixData | null | undefined,
  b: MixData | null | undefined,
  /** Picks the style among equals (the controller passes a hash of the pair). */
  seed = 0,
): AutoMixPlan | AutoMixRefusal {
  if (!a || !b || a.downbeats.length < 8 || b.downbeats.length < 8 || a.phrases.length === 0) {
    return { kind: 'none', reason: 'noData' };
  }
  const key = keyMatch(a.camelot, b.camelot);
  const { i: drop, kind: dropKind } = dropPoint(b);
  if (b.duration - b.downbeats[drop] < MIN_AFTER_SEC) return { kind: 'none', reason: 'noRoom' };
  const first = firstIndex(b);
  const match = matchable(a, b);

  const clash = key === 'clash';

  if (opensAtFull(b)) {
    const plan = ('k' in match ? overlap(a, b, key, match) : null) ?? cutIn(a, b, key);
    if (plan) return plan;
  }

  if ('k' in match) {
    const k = match.k;
    const lead = b.energy && drop > first ? mean(b.energy.slice(Math.max(first, drop - 8), drop)) : null;
    const aBar = (60 / (a.endBpm || a.bpm)) * a.beatsPerBar;
    const far = match.stretch > BIG_STRETCH;
    let want: number = pickBars({ lead, stretch: match.stretch, clash, seed });
    while (want < 16 && want * aBar < Math.max(MIN_BUILD_SEC, meet(1 + match.stretch).outgoing / TEMPO_SLEW)) want *= 2;
    for (const pre of [16, 8, 4, 2, 1]) {
      if (pre > want || !Number.isInteger(pre * k)) continue;
      if (pre * aBar > MAX_BLEND_SEC && pre > 2) continue;
      const point = far ? dropPoint(b, Math.max(MIN_LEAD_BARS, pre * k)) : { i: drop, kind: dropKind };
      const swapB = point.i;
      // Enough of B before its drop, in A bars; and no skipping half of it.
      if (pre * k > swapB - first) continue;
      if (swapB !== drop && b.downbeats[swapB] > b.duration * DROP_SEARCH_SHARE) continue;
      if (b.duration - b.downbeats[swapB] < MIN_AFTER_SEC) continue;
      const i = swapIndex(a, pre);
      if (i === null) continue;
      const timeA = barTimes(a, i - pre, i + TAIL_BARS);
      const timeB = barTimes(b, swapB - pre * k, swapB + TAIL_BARS * k);
      const exitAt = timeA(i - pre);
      const dropA = timeA(i);
      const inFrom = timeB(swapB - pre * k);
      const dropB = timeB(swapB);
      if (inFrom < 0) continue;
      const swapAt = dropA - exitAt;
      const ratio = (dropB - inFrom) / swapAt;
      if (!stretchOk(ratio)) break;
      const ramp = Math.abs(ratio - 1) > SNAP_STRETCH;
      const { tailRate, meetRate, outgoing: stretch } = meet(ratio);
      if (ramp && stretch / swapAt > MAX_TEMPO_SLEW) break;
      const aBarLen = swapAt / pre;
      const quietOut = a.energy ? mean(a.energy.slice(i - pre, i)) < QUIET_OUT : false;
      const quietTail = a.energy ? mean(a.energy.slice(i, i + 4)) < QUIET_OUT : false;
      const fades = pickFades({ beatmatch: true, quietOut, clash, seed });
      // A's tail: as many bars as its music still has.
      const tailBars =
        [TAIL_BARS, 2].find(
          (n) =>
            n <= (clash ? CLASH_TAIL_BARS : TAIL_BARS) &&
            n * aBarLen <= (far ? BIG_STRETCH_TAIL_SEC : MAX_TAIL_SEC) &&
            dropA + n * aBarLen <= Math.min(a.duration, a.contentEnd + 0.5),
        ) ?? 1;
      const length = Math.min(swapAt + tailBars * aBarLen, a.duration - exitAt);
      const rampBars = Math.min(pre, Math.max(2, Math.ceil(stretch / TEMPO_SLEW / aBarLen)));
      const bassSwap = pickBassSwap({ bars: pre, key, fadeIn: fades.fadeIn, dropKind: point.kind, quietOut, ramp, seed });
      const bar = (n: number) => timeA(n) - exitAt;
      const bassAt = bar(bassSwap === 'early' ? i - pre + pre / 4 : bassSwap === 'mid' ? i - pre / 2 : i);
      const rampFrom = ramp ? bar(i - rampBars) : swapAt;
      // At most a bar without bass before the drop: two dropped the level by
      // ~7 dB, and the drop then read as the volume jumping up.
      const outBassAt = bassSwap === 'drop' && (ramp || pre >= 4) ? bar(i - 1) : bassAt;
      const sync: [number, number][] = [];
      for (let n = -pre; n <= tailBars; n++) {
        if (i + n >= a.downbeats.length || swapB + n * k > b.downbeats.length - 1) break;
        sync.push([timeA(i + n), timeB(swapB + n * k)]);
      }
      return {
        kind: 'automix',
        exitAt,
        endAt: exitAt + length,
        inFrom,
        dropAt: dropB,
        inDelay: 0,
        preroll: 0,
        inLevel: PRE_LEVEL,
        rate: ratio,
        outRate: 1,
        tailRate,
        meetRate,
        returnSec: ramp ? Math.min(MAX_RETURN_SEC, Math.max(MIN_RETURN_SEC, Math.abs(meetRate - 1) / RETURN_SLEW)) : 0,
        rampFrom,
        sync,
        bars: pre,
        ...fades,
        cut: false,
        reverbFrom: Math.max(swapAt, length - aBarLen),
        length,
        swapAt,
        bassAt,
        outBassAt,
        bassSwap,
        tailLevel: far || clash ? CLASH_TAIL_LEVEL : quietTail ? 1 : TAIL_LEVEL,
        reverbLevel: 1,
        dropKind: point.kind,
        key,
        barRatio: k,
        beatmatch: true,
      };
    }
  }

  // Filter blend: up to FILTER_BARS of B's bars before its drop, at their own
  // tempos through complementary filters, B's drop on A's phrase start.
  const bFirst = b.downbeats[first];
  const bBar = drop + 1 < b.downbeats.length ? b.downbeats[drop + 1] - b.downbeats[drop] : 2;
  const quietLead =
    b.energy && drop > first && mean(b.energy.slice(Math.max(first, drop - FILTER_BARS_QUIET), drop)) < QUIET_PRE;
  const lead = Math.max(
    0,
    Math.min((quietLead ? FILTER_BARS_QUIET : FILTER_BARS) * bBar, b.downbeats[drop] - Math.min(bFirst, b.contentStart)),
  );
  const aBar = (60 / (a.endBpm || a.bpm)) * a.beatsPerBar;
  // A filters out over whole bars of its own, even when B has less lead-in (B then starts later).
  const build = Math.max(lead, Math.ceil(MIN_FILTER_SEC / aBar) * aBar);
  const i = swapIndex(a, Math.ceil(build / aBar - 1e-6));
  if (i === null) return { kind: 'none', reason: 'noRoom' };
  const dropA = a.downbeats[i];
  // A's dry signal stops on the drop; from its last bar it goes into the reverb, whose tail rings on.
  const tail = REVERB_CUT_SEC;
  const fades = pickFades({ beatmatch: false, quietOut: false, seed });
  // B is heard from `audible` (A's media after the start; B at its own tempo):
  // its deck starts up to PREROLL_SEC earlier, silent, never before the blend
  // starts or before B's first second of audio.
  const audible = build - lead;
  const heardFrom = b.downbeats[drop] - lead;
  const preroll = Math.max(0, Math.min(PREROLL_SEC, audible, heardFrom));
  return {
    kind: 'automix',
    exitAt: dropA - build,
    endAt: dropA + tail,
    inFrom: heardFrom - preroll,
    inDelay: audible - preroll,
    preroll,
    inLevel: FILTER_IN_LEVEL,
    dropAt: b.downbeats[drop],
    rate: 1,
    outRate: 1,
    tailRate: 1,
    meetRate: 1,
    returnSec: 0,
    rampFrom: build,
    sync: [],
    bars: 0,
    ...fades,
    cut: true,
    reverbFrom: Math.max(0, build - aBar),
    length: build + tail,
    swapAt: build,
    bassAt: build,
    outBassAt: build,
    bassSwap: 'drop',
    // A already dipped to FILTER_OUT_LEVEL over the build and is cut on the drop.
    tailLevel: FILTER_OUT_LEVEL,
    reverbLevel: 1,
    dropKind,
    key,
    barRatio: 1,
    beatmatch: false,
    why: 'k' in match ? (match.stretch > BIG_STRETCH ? 'tempo' : 'noRoom') : match.reason,
  };
}

/** A stable seed for a pair of songs (picks the style; the same pair always mixes the same way). */
export function pairSeed(aId: string, bId: string): number {
  let seed = 0;
  for (const ch of `${aId}>${bId}`) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  return seed;
}

/**
 * One automated parameter of a deck over a blend: [seconds after the blend
 * starts, value] points. Filter frequencies (Hz) ramp exponentially, EQ band
 * gains (dB) linearly. `lowpass` / `highpass`: the sweep filters; `mid` /
 * `high`: the EQ bands.
 */
export type Lane = { param: 'highpass' | 'lowpass' | 'mid' | 'high'; points: [number, number][] };

/**
 * The EQ and filters of a blend (`length` / `swapAt` in wall seconds): lanes
 * per deck, worked like a mixer's EQs: the incoming track opens its highs
 * first, then its mids, and the outgoing one gives up the same bands in turn.
 * (The basses swap on their own high-pass pair, see bassAt / outBassAt.)
 * `beatmatch` false: harder filtering (beats don't meet).
 */
export function blendFilters(
  fadeIn: FadeIn,
  fadeOut: FadeOut,
  beatmatch: boolean,
  length: number,
  swapAt: number,
  /** Clashing keys: B's mids stay out until the drop, A's go on it. */
  clash = false,
) {
  const s = swapAt;
  const e = Math.max(length, s + 0.05);
  // The incoming one opens fully just after the drop (it's the hit).
  const open = Math.min(s + 0.04, e);
  const outgoing: Lane[] = [];
  const incoming: Lane[] = [];
  switch (fadeOut) {
    case 'eq':
      // Mids (vocals) make room over the second half of the build, highs go last over the tail.
      outgoing.push({ param: 'mid', points: [[0, 0], [s / 2, -2], [s, clash ? -18 : -9], [e, -26]] });
      outgoing.push({ param: 'high', points: [[0, 0], [s, -3], [e, -22]] });
      break;
    case 'sweepHigh':
      outgoing.push({
        param: 'highpass',
        // Not beat-matched: harder (its kick must be gone before B's comes in).
        points: beatmatch ? [[0, 20], [s / 2, 120], [s, clash ? 900 : 450], [e, 4000]] : [[0, 20], [s, 700], [e, 1500]],
      });
      break;
    case 'sweepLow':
      outgoing.push({
        param: 'lowpass',
        points: beatmatch ? [[0, 20000], [s / 2, 6000], [s, 1800], [e, 350]] : [[0, 20000], [s, 700], [e, 300]],
      });
      break;
    case 'fade':
      outgoing.push({ param: 'mid', points: [[0, 0], [s, -4], [e, -16]] });
      outgoing.push({ param: 'high', points: [[0, 0], [s, 0], [e, -14]] });
      break;
    case 'overlapLow':
      outgoing.push({ param: 'lowpass', points: [[0, 20000], [s, 20000], [e, OVERLAP_LOWPASS_HZ]] });
      break;
    case 'overlapHigh':
      outgoing.push({ param: 'highpass', points: [[0, 10], [s, 10], [e, OVERLAP_HIGHPASS_HZ]] });
      break;
    case 'cut':
      break;
  }
  switch (fadeIn) {
    case 'eq':
      incoming.push({ param: 'high', points: [[0, -20], [s / 2, -3], [s, 0]] });
      incoming.push({ param: 'mid', points: [[0, -22], [s / 2, clash ? -22 : -14], [s, clash ? -18 : -5], [open, 0]] });
      break;
    case 'highpass':
      incoming.push({
        param: 'highpass',
        points: beatmatch ? (clash ? [[0, 4000], [s, 1200], [open, 10]] : [[0, 2500], [s, 250], [open, 10]]) : [[0, 1200], [s, 220], [open, 10]],
      });
      break;
    case 'lowpass':
      incoming.push({
        param: 'lowpass',
        points: beatmatch ? [[0, 350], [s, 4000], [open, 20000]] : [[0, 300], [s, 2000], [open, 20000]],
      });
      break;
    case 'bass':
      incoming.push({ param: 'mid', points: [[0, -8], [s, -4], [open, 0]] });
      break;
    case 'overlapLow':
      incoming.push({ param: 'lowpass', points: [[0, OVERLAP_LOWPASS_HZ], [s, 20000]] });
      break;
    case 'overlapHigh':
      incoming.push({ param: 'highpass', points: [[0, OVERLAP_HIGHPASS_HZ], [s, 10]] });
      break;
    case 'cut':
      break;
  }
  return { outgoing, incoming };
}

/**
 * The time-stretch (WSOLA) trails its position while speeding up: the lag
 * grows by (rate − 1) per second until the search window's edge, ~23.5 ms
 * (measured on the patched stretcher, 44.1 and 48 kHz); slowing down it stays
 * within a few ms ahead/behind (mean ~2 ms). The node reports the position of
 * what is heard; the engine starts the incoming track this much earlier so its
 * downbeats meet the outgoing one's by the drop.
 */
export const STRETCH_EDGE_LAG_SEC = 0.0235;
export function stretchLead(rate: number, untilSec: number): number {
  if (rate > 1) return Math.min(STRETCH_EDGE_LAG_SEC, (rate - 1) * Math.max(0, untilSec));
  if (rate < 1) return 0.002;
  return 0;
}

/** A gain envelope's value at `t` (linear between its points). */
function gainAt(points: [number, number][], t: number): number {
  if (t <= points[0][0]) return points[0][1];
  for (let n = 1; n < points.length; n++) {
    const [t1, g1] = points[n];
    const [t0, g0] = points[n - 1];
    if (t <= t1) return t1 > t0 ? g0 + ((g1 - g0) * (t - t0)) / (t1 - t0) : g1;
  }
  return points[points.length - 1][1];
}

/**
 * Gain envelopes of a blend, as [time 0..1 of the blend, gain] points: B rises
 * (equal power) to `inLevel` by the bass swap (`bassAt`, default the drop),
 * then on to BASS_LEAD_LEVEL by the drop if the basses swapped earlier, and
 * jumps to full on the drop; A holds full (or dips to `outLevel`) until the
 * drop, steps down to `tailLevel` as B hits and falls (equal power) over the
 * rest. No build (drop at the start): B at full at once.
 */
export function blendCurves(
  length: number,
  swapAt: number,
  steps = 16,
  inLevel = PRE_LEVEL,
  outLevel = 1,
  bassAt = swapAt,
  tailLevel = outLevel,
  /** B silent until then (seconds of the blend): its deck pre-rolls. */
  silentUntil = 0,
) {
  const outgoing: [number, number][] = [[0, 1]];
  const incoming: [number, number][] = [];
  const s = Math.min(Math.max(swapAt / length, 0), 0.98);
  const bs = Math.min(Math.max(bassAt / length, 0), s);
  // The jump to full on the drop, ~15 ms (in blend time).
  const step = Math.min(0.015 / Math.max(length, 0.05), (1 - s) / 4);
  if (s < 0.01) {
    incoming.push([0, 1], [1, 1]);
  } else {
    const rise = bs > 0.01 && bs < s - 0.01 ? bs : s;
    for (let n = 0; n <= steps; n++) {
      const x = n / steps;
      incoming.push([x * rise, inLevel * Math.sin((x * Math.PI) / 2)]);
    }
    if (rise < s) incoming.push([s, Math.max(inLevel, BASS_LEAD_LEVEL)]);
    incoming.push([s + step, 1], [1, 1]);
  }
  if (outLevel < 1 && s > 0) {
    // A dips to outLevel by the drop (equal power from full).
    for (let n = 1; n <= steps; n++) {
      const x = n / steps;
      outgoing.push([x * s, Math.sqrt(1 - (1 - outLevel * outLevel) * x)]);
    }
  }
  if (silentUntil > 0) {
    // Muted while the deck pre-rolls, then on the curve (a ~5 ms step).
    const u = Math.min(silentUntil / length, s);
    const e = Math.min(0.005 / Math.max(length, 0.05), step / 2);
    const v = gainAt(incoming, u + e);
    incoming.splice(0, incoming.length, [0, 0], [u, 0], [u + e, v], ...incoming.filter(([t]) => t > u + e));
  }
  // A steps down to tailLevel with B's hit (same ~15 ms), then falls.
  const tail = Math.min(outLevel, tailLevel);
  if (s > 0 && tail < outLevel) outgoing.push([s, outLevel]);
  const t0 = s > 0 && tail < outLevel ? s + step : s;
  for (let n = 0; n <= steps; n++) {
    const x = n / steps;
    outgoing.push([t0 + x * (1 - t0), tail * Math.cos((x * Math.PI) / 2)]);
  }
  return { incoming, outgoing };
}

/**
 * Gain envelopes of the `overlap` and `cut` fades (same points as blendCurves).
 * overlap: both at full throughout, the filters do the work (levelCurves keeps
 * the sum at one track). cut: B at full from its first sample; A holds until
 * the drop, steps down to CUT_TAIL_LEVEL and is gone by the end.
 */
export function plainCurves(fade: 'overlap' | 'cut', length: number, swapAt: number) {
  const edge = Math.min(0.03 / Math.max(length, 0.05), 0.25);
  if (fade === 'overlap') {
    return {
      incoming: [[0, 0], [edge, 1], [1, 1]] as [number, number][],
      outgoing: [[0, 1], [1 - edge, 1], [1, 0]] as [number, number][],
    };
  }
  const s = Math.min(Math.max(swapAt / length, 0), 0.95);
  const t0 = s + Math.min(edge, (1 - s) / 4);
  const outgoing: [number, number][] = s > 0 ? [[0, 1], [s, 1]] : [[0, 1]];
  for (let n = 0; n <= 8; n++) {
    outgoing.push([t0 + (n / 8) * (1 - t0), n === 8 ? 0 : CUT_TAIL_LEVEL * Math.cos((n / 8) * (Math.PI / 2))]);
  }
  return { incoming: [[0, 1], [1, 1]] as [number, number][], outgoing };
}

/** Where the loudness of music sits, roughly: equal shares around these frequencies. */
const LOUDNESS_BANDS_HZ = [80, 400, 1200, 5000];
/** Two tracks on one beat add up to a bit more than their powers. */
const BEAT_CORRELATION = 0.2;

/** A lane's value at `t` seconds (frequencies move exponentially, dB linearly), or `rest` without one. */
function laneAt(lanes: Lane[], param: Lane['param'], t: number, rest: number): number {
  const points = lanes.find((l) => l.param === param)?.points;
  if (!points) return rest;
  if (param === 'mid' || param === 'high') return gainAt(points, t);
  return Math.exp(gainAt(points.map(([x, v]) => [x, Math.log(v)]), t));
}

/** Share of a deck's loudness (power, 0..1) that its filters let through at `t` seconds. */
function filteredPower(lanes: Lane[], bassCut: boolean, t: number): number {
  const hp = laneAt(lanes, 'highpass', t, 10);
  const lp = laneAt(lanes, 'lowpass', t, 20000);
  const mid = laneAt(lanes, 'mid', t, 0);
  const high = laneAt(lanes, 'high', t, 0);
  const shares = LOUDNESS_BANDS_HZ.map((f, n) => {
    const db = [0, mid / 2, mid, high][n];
    const bass = bassCut && n === 0 ? 0 : 1;
    return (bass * 10 ** (db / 10)) / (1 + (hp / f) ** 4) / (1 + (f / lp) ** 4);
  });
  return mean(shares);
}

/**
 * The blend's gain curves turned down together wherever the two tracks (as
 * their filters leave them) and the reverb add up to more than one track
 * alone: a blend must not be louder than the music around it. Never turned up,
 * so the bars without bass still make room for the drop. Times in wall seconds.
 */
export function levelCurves(
  curves: { incoming: [number, number][]; outgoing: [number, number][] },
  fx: { incoming: Lane[]; outgoing: Lane[] },
  t: { length: number; bassIn: number; bassOut: number; reverbFrom: number; reverbLevel: number },
) {
  const { length } = t;
  const times = new Set<number>();
  for (const [x] of [...curves.incoming, ...curves.outgoing]) times.add(x);
  for (let n = 0; n <= 32; n++) times.add(n / 32);
  for (const b of [t.bassIn, t.bassOut]) {
    for (const x of [b - 0.02, b + 0.02]) if (x > 0 && x < length) times.add(x / length);
  }
  const incoming: [number, number][] = [];
  const outgoing: [number, number][] = [];
  for (const x of [...times].sort((p, q) => p - q)) {
    const sec = x * length;
    const a = gainAt(curves.outgoing, x);
    const b = gainAt(curves.incoming, x);
    const passA = filteredPower(fx.outgoing, sec >= t.bassOut, sec);
    const pa = a * a * passA;
    const pb = b * b * filteredPower(fx.incoming, sec < t.bassIn, sec);
    // The room is ~3 dB louder than what goes into it.
    const send = sec > t.reverbFrom && length > t.reverbFrom
      ? t.reverbLevel * Math.min(1, (sec - t.reverbFrom) / (0.6 * (length - t.reverbFrom)))
      : 0;
    const pr = 2 * (send * TAIL_REVERB_MIX) ** 2 * passA;
    const scale = Math.min(1, 1 / Math.sqrt(pa + pb + pr + 2 * BEAT_CORRELATION * Math.sqrt(pa * pb)));
    outgoing.push([x, a * scale]);
    // It plays on alone from the end: at full by then.
    incoming.push([x, x >= 1 ? b : b * scale]);
  }
  return { incoming, outgoing };
}
