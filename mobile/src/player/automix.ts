/**
 * AutoMix (phase 7b): how to mix the current track into the next one like a
 * DJ, from the analyzer's data (SongMix, analyzer/mix.py). Pure logic, guarded
 * by automix.selfcheck.mjs; the engine plays the plan (Transition `automix` in
 * src/audio/types.ts) and the controller falls back to the 7a crossfade when
 * planAutoMix() says no.
 *
 * "Mix into the drop" (third design, after listening: blends over A's quiet
 * outro into B's intro were mush with no impact):
 * - The drop is the moment of the swap (`swapAt`): a phrase start in A's
 *   ending where A's body ends (its outro start; else the latest phrase that
 *   fits), and in B its drop, the first big energy jump in its opening (else
 *   where its body starts). There B hits at full with its bass and A leaves
 *   over a tail through its EQ / filters (not cut).
 * - How A leaves (`fadeOut`) and B comes in (`fadeIn`) are picked for the
 *   situation (pickFades): A leaves by `eq` (DJ 3-band: mids dip over the
 *   build, bass killed on the drop, highs last over a 2-bar tail),
 *   `sweepHigh` (thins out through a rising high-pass), `sweepLow` (goes
 *   muffled through a falling low-pass), `fade` (already quiet: a long plain
 *   fade) or `echo` (tempos apart: its last beat repeats in B's tempo while
 *   the dry track stops, so nothing drifts); B comes in by `bass` (bass cut
 *   until the drop), `eq` (bass cut, mids low, opening on the drop),
 *   `highpass` (thin, opening on the drop) or `lowpass` (from under water,
 *   the highs opening towards the drop), complementing A's band.
 * - Before it, B's last `bars` bars before its drop run under A, bass cut and
 *   below A's level (`PRE_LEVEL`), beat-matched: a build, not two full mixes.
 *   2 bars on clashing keys, else 4; 8 when what B plays before its drop is
 *   quiet (an intro without much going on).
 * - Like Spotify, A is "shortened" to where the blend starts (`exitAt`): the
 *   player shows that as its duration and seeking stops before it.
 * - Tempo: A always plays at its own tempo (`outRate` 1). B plays the build
 *   stretched to A's tempo (`rate`, pitch kept), quiet and filtered under A,
 *   and snaps to its own on the drop (engine). Stretching a track heard alone
 *   was audible: the stretcher's 20 ms windows make low bass (808s) waver.
 *   On the drop A's tail takes B's tempo (stretched, but quiet, filtered and
 *   under B), so its EQ / filter tail stays in step whatever the gap.
 * - Pairs that can't be beat-matched (tempos > 12% apart, unsteady tempo,
 *   other meter) or with no room before B's drop get a `filter` blend
 *   (`beatmatch: false`): over up to 2 of B's bars before its drop A fades
 *   down through a rising high-pass (its drums and bass go first) while B
 *   rises thin through an opening high-pass, at their own tempos, so the
 *   beats that don't meet are mostly filtered away; B's drop lands on A's
 *   phrase start and A is gone half a bar later. Only missing analysis falls
 *   back to the 7a crossfade setting.
 */

export type MixData = {
  duration: number;
  bpm: number;
  beatsPerBar: number;
  startBpm: number;
  startStable: boolean;
  endBpm: number;
  endStable: boolean;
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

/** Tempo gap a pair may have to beat-match (±10%): B takes it all during the build. */
export const MAX_STRETCH = 0.1;
/** A's tail after the drop when the tempos match, in its bars. */
const TAIL_BARS = 2;
/** A counts as already quiet over the build below this mean energy (→ plain fade). */
const QUIET_OUT = 0.4;
/** Echo-out: feedback per repeat, and how many repeats until it's cut. */
export const ECHO_FEEDBACK = 0.45;
export const ECHO_REPEATS = 8;
/** Longest echo repeat time (a beat), seconds (the deck's delay line). */
const ECHO_MAX_BEAT = 1.5;
/** Longest build, wall seconds. */
export const MAX_BLEND_SEC = 20;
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
/** What B plays before its drop counts as quiet below this mean energy (allows 8 bars). */
const QUIET_PRE = 0.35;
/** Filter blend (no beat-match): at most this many of B's bars before its drop. */
const FILTER_BARS = 2;
/** Filter blend: B rises to / A falls to these levels by the drop. */
export const FILTER_IN_LEVEL = 0.6;
export const FILTER_OUT_LEVEL = 0.5;
/**
 * Clashing keys: B's level under A before the drop. Two keys at once is what
 * sounds like a pitch jump; kept low, the key change happens on the drop like
 * an ordinary track change.
 */
export const CLASH_IN_LEVEL = 0.35;

export type FadeOut = 'eq' | 'sweepHigh' | 'sweepLow' | 'fade' | 'echo';
export type FadeIn = 'bass' | 'eq' | 'highpass' | 'lowpass';

/**
 * How A leaves and B comes in, for the situation:
 * - not beat-matched → A echoes out in B's tempo (a tail would clash);
 * - A already quiet over the build → a long plain fade;
 * - else by pair among eq / sweepHigh / sweepLow (clashing keys: no
 *   sweepHigh — A's mids and harmony would stay over B);
 * - B complements A's band: A thins out → B from under water; A goes
 *   muffled → B thin; A's EQ → B's EQ; else bass cut or EQ by pair; not
 *   beat-matched or clashing → thin (no second bass line, little harmony).
 */
export function pickFades(o: {
  beatmatch: boolean;
  inStep: boolean;
  key: KeyMatch;
  quietOut: boolean;
  seed: number;
}): { fadeOut: FadeOut; fadeIn: FadeIn } {
  const seed = Math.abs(Math.floor(o.seed));
  let fadeOut: FadeOut;
  if (!o.beatmatch || !o.inStep) fadeOut = 'echo';
  else if (o.quietOut) fadeOut = 'fade';
  else {
    const pool: FadeOut[] = o.key === 'clash' ? ['eq', 'sweepLow'] : ['eq', 'sweepHigh', 'sweepLow'];
    fadeOut = pool[seed % pool.length];
  }
  let fadeIn: FadeIn;
  if (!o.beatmatch) fadeIn = 'highpass';
  else if (fadeOut === 'sweepHigh') fadeIn = 'lowpass';
  else if (fadeOut === 'sweepLow') fadeIn = 'highpass';
  else if (fadeOut === 'eq') fadeIn = 'eq';
  else if (o.key === 'clash') fadeIn = 'highpass';
  else fadeIn = (['bass', 'eq', 'lowpass'] as const)[Math.floor(seed / 7) % 3];
  return { fadeOut, fadeIn };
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
  /** Seconds of A's media after `exitAt` before B starts (a filter blend where B has less lead-in than A's filter-out). */
  inDelay: number;
  /** B's time of its drop (it lands on A's `exitAt + swapAt`). */
  dropAt: number;
  /** B's playback rate during the build (pitch kept); it snaps to 1 on the drop. */
  rate: number;
  /** A's tempo factor (1: A is never stretched; kept for the controller's glide). */
  outRate: number;
  /** B's level under A before the drop (lower on clashing keys). */
  inLevel: number;
  /** A's bars B plays under A before the drop (filter blend: 0). */
  bars: number;
  fadeOut: FadeOut;
  fadeIn: FadeIn;
  /** Echo-out: the repeat time, wall seconds (B's beat at its own tempo); 0 without echo. */
  echoBeat: number;
  /** Blend length, seconds of A's media (wall seconds: / outRate). */
  length: number;
  /** The drop (bass swap, A cut), seconds of A's media after the start. */
  swapAt: number;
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

/** Longest build the keys allow, in bars (8 only over a quiet lead-in). */
export function barsForKey(key: KeyMatch): number {
  if (key === 'clash') return 2;
  return 4;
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
 * B's drop (a downbeat index): the earliest phrase or half-phrase start in its
 * opening (up to 8 bars into its body) where the music jumps in energy; else
 * where its body starts.
 */
export function dropIndex(b: MixData): number {
  const first = firstIndex(b);
  const body = Math.max(first, nearestIndex(b.downbeats, b.introEnd));
  const e = b.energy;
  if (!e || e.length < b.downbeats.length - 1) return body;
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
    if (after >= DROP_LEVEL && jump >= DROP_JUMP) return i;
    if (after >= DROP_LEVEL && jump > 0.1 && (!best || jump > best.jump)) best = { i, jump };
  }
  return best ? best.i : body;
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

/** B's beat at its drop (seconds at its own tempo), for echo repeats; 0 if too long for the delay line. */
function beatOf(b: MixData, drop: number): number {
  const d = b.downbeats;
  const bar = drop + 1 < d.length ? d[drop + 1] - d[drop] : d[drop] - d[drop - 1];
  const beat = bar / b.beatsPerBar;
  return beat > 0.05 && beat <= ECHO_MAX_BEAT ? beat : 0;
}

/** Whether the pair can be beat-matched, and B bars per A bar. */
function matchable(a: MixData, b: MixData): { k: number } | AutoMixRefusal {
  if (a.beatsPerBar !== b.beatsPerBar) return { kind: 'none', reason: 'meter' };
  if (!a.endStable || !b.startStable) return { kind: 'none', reason: 'unstable' };
  const tempoA = a.endBpm || a.bpm;
  const tempoB = b.startBpm || b.bpm;
  if (!(tempoA > 0 && tempoB > 0)) return { kind: 'none', reason: 'noData' };
  // m: B's tempo as heard against A's (B at half A's tempo → m = 2); its bars
  // are then m times longer, so k = 1 / m B-bars per A-bar.
  const m = [1, 2, 0.5].reduce((best, x) =>
    Math.abs(Math.log((tempoB * x) / tempoA)) < Math.abs(Math.log((tempoB * best) / tempoA)) ? x : best,
  );
  if (Math.abs(Math.log((tempoB * m) / tempoA)) > Math.log(1 + MAX_STRETCH) + 0.01) {
    return { kind: 'none', reason: 'tempo' };
  }
  return { k: 1 / m };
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
  const drop = dropIndex(b);
  if (b.duration - b.downbeats[drop] < MIN_AFTER_SEC) return { kind: 'none', reason: 'noRoom' };
  const first = firstIndex(b);
  const match = matchable(a, b);

  if ('k' in match) {
    const k = match.k;
    // B bars available before its drop, in A bars.
    const room = Math.floor((drop - first) / k);
    const quiet = b.energy ? mean(b.energy.slice(Math.max(first, drop - 8), drop)) < QUIET_PRE : false;
    const cap = key !== 'clash' && quiet ? 8 : barsForKey(key);
    const aBar = (60 / (a.endBpm || a.bpm)) * a.beatsPerBar;
    for (const pre of [8, 4, 2, 1]) {
      if (pre > cap || pre > room || !Number.isInteger(pre * k)) continue;
      if (pre * aBar > MAX_BLEND_SEC && pre > 2) continue;
      const i = swapIndex(a, pre);
      if (i === null) continue;
      const exitAt = a.downbeats[i - pre];
      const dropA = a.downbeats[i];
      const inFrom = b.downbeats[drop - pre * k];
      const ratio = (b.downbeats[drop] - inFrom) / (dropA - exitAt);
      if (!(Math.abs(Math.log(ratio)) <= Math.log(1 + MAX_STRETCH))) break;
      const aBarLen = (dropA - exitAt) / pre;
      const quietOut = a.energy ? mean(a.energy.slice(i - pre, i)) < QUIET_OUT : false;
      const fades = pickFades({ beatmatch: true, inStep: true, key, quietOut, seed });
      const echoBeat = fades.fadeOut === 'echo' ? beatOf(b, drop) : 0;
      // A's tail (its media seconds; it plays them in B's tempo): 2 bars
      // through its EQ / filters (1 if A ends sooner); echo, one dry beat.
      const tail =
        fades.fadeOut === 'echo'
          ? aBarLen / a.beatsPerBar
          : dropA + TAIL_BARS * aBarLen <= a.duration
            ? TAIL_BARS * aBarLen
            : aBarLen;
      return {
        kind: 'automix',
        exitAt,
        endAt: dropA + tail,
        inFrom,
        dropAt: b.downbeats[drop],
        inDelay: 0,
        inLevel: key === 'clash' ? CLASH_IN_LEVEL : PRE_LEVEL,
        rate: ratio,
        outRate: 1,
        bars: pre,
        ...fades,
        echoBeat,
        length: dropA + tail - exitAt,
        swapAt: dropA - exitAt,
        key,
        barRatio: k,
        beatmatch: true,
      };
    }
  }

  // Filter blend: up to FILTER_BARS of B's bars before its drop, at their own
  // tempos, B's drop on A's phrase start.
  const bFirst = b.downbeats[first];
  const bBar = drop + 1 < b.downbeats.length ? b.downbeats[drop + 1] - b.downbeats[drop] : 2;
  const lead = Math.max(0, Math.min(FILTER_BARS * bBar, b.downbeats[drop] - Math.min(bFirst, b.contentStart)));
  const aBar = (60 / (a.endBpm || a.bpm)) * a.beatsPerBar;
  // A filters out over at least one of its bars, even when B has less lead-in (B then starts later).
  const build = Math.max(lead, aBar);
  const i = swapIndex(a, Math.ceil(build / aBar - 1e-6));
  if (i === null) return { kind: 'none', reason: 'noRoom' };
  const dropA = a.downbeats[i];
  // One dry beat of A after the drop, then its echo in B's tempo.
  const tail = (a.downbeats[i + 1] - dropA) / a.beatsPerBar;
  const fades = pickFades({ beatmatch: false, inStep: false, key, quietOut: false, seed });
  return {
    kind: 'automix',
    exitAt: dropA - build,
    endAt: dropA + tail,
    inFrom: b.downbeats[drop] - lead,
    inDelay: build - lead,
    inLevel: key === 'clash' ? CLASH_IN_LEVEL : FILTER_IN_LEVEL,
    dropAt: b.downbeats[drop],
    rate: 1,
    outRate: 1,
    bars: 0,
    ...fades,
    echoBeat: beatOf(b, drop),
    length: build + tail,
    swapAt: build,
    key,
    barRatio: 1,
    beatmatch: false,
    why: 'k' in match ? 'noRoom' : match.reason,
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
 * `high`: the EQ bands (the bass shelf is the bass swap's, see the flags).
 */
export type Lane = { param: 'highpass' | 'lowpass' | 'mid' | 'high'; points: [number, number][] };

/**
 * The EQ and filters of a blend (`length` / `swapAt` in wall seconds): lanes
 * per deck and whether each one's bass shelf cuts (incoming: until the drop;
 * outgoing: from it). `beatmatch` false: harder filtering (beats don't meet).
 */
export function blendFilters(fadeIn: FadeIn, fadeOut: FadeOut, beatmatch: boolean, length: number, swapAt: number) {
  const s = swapAt;
  const e = Math.max(length, s + 0.05);
  // The incoming one opens fully just after the drop (it's the hit).
  const open = Math.min(s + 0.04, e);
  const outgoing: Lane[] = [];
  const incoming: Lane[] = [];
  switch (fadeOut) {
    case 'eq':
      // Mids (vocals) make room over the build, highs go last over the tail.
      outgoing.push({ param: 'mid', points: [[0, 0], [s, -10], [e, -20]] });
      outgoing.push({ param: 'high', points: [[0, 0], [s, 0], [e, -20]] });
      break;
    case 'sweepHigh':
      outgoing.push({ param: 'highpass', points: [[0, 20], [s, 350], [e, 3000]] });
      break;
    case 'sweepLow':
      outgoing.push({ param: 'lowpass', points: [[0, 20000], [s, 1200], [e, 300]] });
      break;
    case 'fade':
      outgoing.push({ param: 'high', points: [[0, 0], [s, 0], [e, -12]] });
      break;
    case 'echo':
      outgoing.push({
        param: 'highpass',
        points: beatmatch ? [[0, 20], [s, 150], [e, 400]] : [[0, 20], [s, 700], [e, 1500]],
      });
      break;
  }
  switch (fadeIn) {
    case 'eq':
      incoming.push({ param: 'mid', points: [[0, -12], [s, -6], [open, 0]] });
      break;
    case 'highpass':
      incoming.push({
        param: 'highpass',
        points: beatmatch ? [[0, 700], [s, 140], [open, 10]] : [[0, 1200], [s, 220], [open, 10]],
      });
      break;
    case 'lowpass':
      incoming.push({ param: 'lowpass', points: [[0, 500], [s, 4000], [open, 20000]] });
      break;
    case 'bass':
      break;
  }
  return {
    outgoing,
    incoming,
    inBassCut: fadeIn !== 'highpass',
    outBassCut: fadeOut !== 'sweepLow',
  };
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

/**
 * Gain envelopes of a blend, as [time 0..1 of the blend, gain] points: B rises
 * (equal power) to `inLevel` by the drop and jumps to full on it; A holds
 * full (or dips to `outLevel`) until the drop and falls (equal power) over the
 * rest. No build (drop at the start): B at full at once.
 */
export function blendCurves(length: number, swapAt: number, steps = 16, inLevel = PRE_LEVEL, outLevel = 1) {
  const outgoing: [number, number][] = [[0, 1]];
  const incoming: [number, number][] = [];
  const s = Math.min(Math.max(swapAt / length, 0), 0.98);
  // The jump to full on the drop, ~15 ms (in blend time).
  const step = Math.min(0.015 / Math.max(length, 0.05), (1 - s) / 4);
  if (s < 0.01) {
    incoming.push([0, 1], [1, 1]);
  } else {
    for (let n = 0; n <= steps; n++) {
      const x = n / steps;
      incoming.push([x * s, inLevel * Math.sin((x * Math.PI) / 2)]);
    }
    incoming.push([s + step, 1], [1, 1]);
  }
  if (outLevel < 1 && s > 0) {
    // A dips to outLevel by the drop (equal power from full).
    for (let n = 1; n <= steps; n++) {
      const x = n / steps;
      outgoing.push([x * s, Math.sqrt(1 - (1 - outLevel * outLevel) * x)]);
    }
  }
  for (let n = 0; n <= steps; n++) {
    const x = n / steps;
    outgoing.push([s + x * (1 - s), outLevel * Math.cos((x * Math.PI) / 2)]);
  }
  return { incoming, outgoing };
}
