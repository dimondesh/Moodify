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
 *   muffled through a falling low-pass) or `fade` (already quiet: a long
 *   plain fade); not beat-matched, its dry signal is cut on the drop (`cut`)
 *   and its last bar rings on in a reverb, so nothing drifts; B comes in by `bass` (bass cut
 *   until the drop), `eq` (bass cut, mids low, opening on the drop),
 *   `highpass` (thin, opening on the drop) or `lowpass` (from under water,
 *   the highs opening towards the drop), complementing A's band.
 * - Before it, B's last `bars` bars before its drop run under A, bass cut and
 *   below A's level (`PRE_LEVEL`), beat-matched: a build, not two full mixes.
 *   2, 4 or 8 (pickBars).
 * - Like Spotify, A is "shortened" to where the blend starts (`exitAt`): the
 *   player shows that as its duration and seeking stops before it.
 * - Tempo: A always plays at its own tempo (`outRate` 1). B plays the build
 *   stretched to A's tempo (`rate`, pitch kept), quiet and filtered under A,
 *   and snaps to its own on the drop (engine). Stretching a track heard alone
 *   was audible: the stretcher's 20 ms windows make low bass (808s) waver.
 *   On the drop A's tail takes B's tempo (stretched, but quiet, filtered and
 *   under B), so its EQ / filter tail stays in step whatever the gap.
 * - Pairs that can't be beat-matched (tempos > 20 BPM / 20% apart, unsteady tempo,
 *   other meter) or with no room before B's drop get a `filter` blend
 *   (`beatmatch: false`): over up to 2 of B's bars before its drop (1 on
 *   clashing keys) A fades down through one filter while B rises through the
 *   complementary one (A high-pass / B low-pass, or A low-pass / B
 *   high-pass), at their own tempos, so only one kick is heard; B's drop lands on A's
 *   phrase start, where A's dry signal stops and its reverb tail rings on over B. Only missing analysis falls
 *   back to the 7a crossfade setting.
 * - After listening (round 4): A steps down to
 *   `tailLevel` as B hits (its tail at full competed with B), one bar on
 *   clashing keys; the basses swap early, mid-way or on the drop
 *   (pickBassSwap), always on A's downbeat; a low-passed A loses its bass on
 *   the swap too (two bass lines before); A's dry signal is cut on the drop
 *   when it's `cut` (a dry beat over B's drop sounded like the
 *   swap being late). Every blend sends A into a reverb (TAIL_REVERB_MIX)
 *   from its last bar (`cut`) or from the drop (others), so a tail rings
 *   on instead of A just stopping; it replaced a delay echo.
 * - Round 5: A's exit (EQ / high-pass / low-pass) and B's entry (bass cut /
 *   EQ / high-pass / low-pass) combine freely by pair; bass is cut by a
 *   high-pass pair at 120 Hz (24 dB/oct) instead of a shelf, whose leftover
 *   overtones sat under the other bass line; clashing keys get a short
 *   filter blend (`why: 'key'`).
 * - Round 6: beat-matching up to ±20 BPM (±20% at most), was ±10%; the
 *   build is 2, 4 or 8 bars, picked for the pair (pickBars).
 * - Round 7: a track that opens at full (under MIN_LEAD_BARS before its
 *   drop) no longer comes in on its first bar: its swap moves to its next
 *   phrase or half-phrase start (`dropKind: 'pushed'`), so its opening comes
 *   in under A through a filter and its deck starts with room to pre-roll;
 *   clashing keys get one quiet filtered bar of B before its drop instead of
 *   a cut; blends without beat-matching pick complementary filters by pair.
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

/**
 * Tempo gap a pair may have to beat-match: ±20 BPM (like Spotify), and at
 * most ±20% (20 BPM is a quarter of an 80 BPM track). B takes it all during
 * the build, quiet under A, and snaps to its own tempo on the drop.
 */
export const MAX_BPM_GAP = 20;
export const MAX_STRETCH = 0.2;
/** Above this stretch the build is kept to 2 bars (less time stretched, and B's tempo jump comes sooner). */
const BIG_STRETCH = 0.08;
/** What B plays before its drop counts as loud above this mean energy (a 2-bar build: two loud tracks at once are mush). */
const LOUD_PRE = 0.7;
/** A's tail after the drop when the tempos match, in its bars. */
const TAIL_BARS = 2;
/** A counts as already quiet over the build below this mean energy (→ plain fade). */
const QUIET_OUT = 0.4;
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
 * The reverb A's tail goes into (engine: a medium room, its own convolver,
 * not the user's effect): wet level against the dry, ~20-30% so the tail
 * stays without washing over B's drop.
 */
export const TAIL_REVERB_MIX = 0.25;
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
/** What B plays before its drop counts as quiet below this mean energy (an 8-bar build). */
const QUIET_PRE = 0.35;
/** Filter blend (no beat-match): at most this many of B's bars before its drop. */
const FILTER_BARS = 2;
/** Clashing keys: B's bars before its drop, thin and quiet (a short blend, not none: a cut left a hole). */
const CLASH_LEAD_BARS = 1;
/** Clashing keys: B's level under A before its drop. */
export const CLASH_IN_LEVEL = 0.35;
/**
 * B gets at least this many bars of its own audio before the swap: one that
 * opens at full has its swap moved to its next phrase or half-phrase start
 * (at least PUSH_BARS in), so its opening can come in under A through a
 * filter instead of being cut in on its first bar.
 */
const MIN_LEAD_BARS = 2;
const PUSH_BARS = 4;
/** Filter blend: B rises to / A falls to these levels by the drop. */
export const FILTER_IN_LEVEL = 0.6;
export const FILTER_OUT_LEVEL = 0.5;
/**
 * A's level the moment B hits (the drop), then falling to silence over its
 * tail: at full it competed with B's drop.
 */
export const TAIL_LEVEL = 0.5;
/**
 * Clashing keys (Camelot, e.g. a tritone apart): no blend of the two
 * harmonies at all. A leaves alone through a rising high-pass over its last
 * bar, B drops on A's phrase from its own drop, A is cut there and only a
 * quieter reverb tail (this share of the send) of its thinned last bar rings on.
 */
export const CLASH_REVERB_LEVEL = 0.5;
/** B's level by the drop after an early / mid bass swap (its bass carries the mix by then). */
export const BASS_LEAD_LEVEL = 0.85;

export type FadeOut = 'eq' | 'sweepHigh' | 'sweepLow' | 'fade';
export type FadeIn = 'bass' | 'eq' | 'highpass' | 'lowpass';
/**
 * Where in the build the basses swap (always on one of A's downbeats):
 * `early` a quarter in, `mid` halfway, `drop` on the drop.
 */
export type BassSwap = 'early' | 'mid' | 'drop';
/** What B's swap point is: an energy jump, where its body starts, or pushed past an opening that starts at full. */
export type DropKind = 'drop' | 'body' | 'pushed';

/**
 * Where the basses swap, for the situation:
 * - on the drop when the build is short (< 4 bars), the keys clash (B's bass
 *   under A's harmony is the dissonance), or B comes in through a high-pass
 *   (its bass is filtered until the drop anyway);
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
  seed: number;
}): BassSwap {
  if (o.bars < 4 || o.key === 'clash' || o.fadeIn === 'highpass') return 'drop';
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
 * - else A leaves by EQ, high-pass or low-pass, and B comes in by bass cut,
 *   EQ, high-pass or low-pass, picked independently by pair: every
 *   combination happens (B's bass is cut by its own high-pass pair whatever
 *   its entry).
 */
export function pickFades(o: {
  beatmatch: boolean;
  inStep: boolean;
  quietOut: boolean;
  seed: number;
}): { fadeOut: FadeOut; fadeIn: FadeIn } {
  const seed = Math.abs(Math.floor(o.seed));
  if (!o.beatmatch || !o.inStep) {
    return seed % 2 ? { fadeOut: 'sweepLow', fadeIn: 'highpass' } : { fadeOut: 'sweepHigh', fadeIn: 'lowpass' };
  }
  const outs: FadeOut[] = ['eq', 'sweepHigh', 'sweepLow'];
  const ins: FadeIn[] = ['bass', 'eq', 'highpass', 'lowpass'];
  return {
    fadeOut: o.quietOut ? 'fade' : outs[seed % outs.length],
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
  /** A's dry signal is cut on the drop (not beat-matched): its last bar goes into the reverb instead of a tail. */
  cut: boolean;
  /** Where A starts going into the tail reverb (A's media after the start): its last bar when `cut`, else the drop. */
  reverbFrom: number;
  /** Blend length, seconds of A's media (wall seconds: / outRate). */
  length: number;
  /** The drop (A cut), seconds of A's media after the start. */
  swapAt: number;
  /** Where the basses swap, seconds of A's media after the start (≤ swapAt, on an A downbeat). */
  bassAt: number;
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
  reason: 'noData' | 'meter' | 'unstable' | 'tempo' | 'noRoom' | 'key';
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
export function dropPoint(b: MixData): { i: number; kind: DropKind } {
  const first = firstIndex(b);
  const found = findDrop(b, first);
  if (found.i - first >= MIN_LEAD_BARS) return found;
  const starts = new Set<number>([first + PUSH_BARS]);
  for (const p of phraseIndices(b)) {
    starts.add(p);
    starts.add(p + 4);
  }
  const i = [...starts].sort((x, y) => x - y).find((x) => x >= first + PUSH_BARS)!;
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

/** Whether the pair can be beat-matched, and B bars per A bar. */
function matchable(a: MixData, b: MixData): { k: number; stretch: number } | AutoMixRefusal {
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
  const ratio = tempoA / (tempoB * m);
  if (!stretchOk(ratio, tempoA)) return { kind: 'none', reason: 'tempo' };
  return { k: 1 / m, stretch: Math.abs(ratio - 1) };
}

/** B's rate `ratio` against A's tempo: within ±MAX_BPM_GAP and ±MAX_STRETCH (with a little slack for detection). */
function stretchOk(ratio: number, tempoA: number): boolean {
  // B's (heard) tempo is tempoA / ratio.
  return Math.abs(tempoA - tempoA / ratio) <= MAX_BPM_GAP + 0.5 && Math.abs(Math.log(ratio)) <= Math.log(1 + MAX_STRETCH) + 0.01;
}

/**
 * Build length in A bars (2, 4 or 8), for the situation; shorter ones are
 * tried when it doesn't fit:
 * - tempos far apart (> 8%) → 2: B stretched for less time;
 * - B's lead-in quiet (an intro with little going on) → 8: a long blend;
 * - B's lead-in loud → 2: two loud tracks at once are mush;
 * - in between → 4 or 8 (quieter half) or 2 or 4 (louder half), by pair;
 * - no energy data → 4.
 */
export function pickBars(o: { lead: number | null; stretch: number; seed: number }): 2 | 4 | 8 {
  const pick = Math.floor(Math.abs(Math.floor(o.seed)) / 97) % 2;
  if (o.stretch > BIG_STRETCH) return 2;
  if (o.lead === null) return 4;
  if (o.lead < QUIET_PRE) return 8;
  if (o.lead > LOUD_PRE) return 2;
  if (o.lead < 0.5) return pick ? 8 : 4;
  return pick ? 4 : 2;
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

  if ('k' in match && key !== 'clash') {
    const k = match.k;
    // B bars available before its drop, in A bars.
    const room = Math.floor((drop - first) / k);
    const lead = b.energy && drop > first ? mean(b.energy.slice(Math.max(first, drop - 8), drop)) : null;
    const want = pickBars({ lead, stretch: match.stretch, seed });
    const aBar = (60 / (a.endBpm || a.bpm)) * a.beatsPerBar;
    for (const pre of [8, 4, 2, 1]) {
      if (pre > want || pre > room || !Number.isInteger(pre * k)) continue;
      if (pre * aBar > MAX_BLEND_SEC && pre > 2) continue;
      const i = swapIndex(a, pre);
      if (i === null) continue;
      const exitAt = a.downbeats[i - pre];
      const dropA = a.downbeats[i];
      const inFrom = b.downbeats[drop - pre * k];
      const ratio = (b.downbeats[drop] - inFrom) / (dropA - exitAt);
      if (!stretchOk(ratio, a.endBpm || a.bpm)) break;
      const aBarLen = (dropA - exitAt) / pre;
      const quietOut = a.energy ? mean(a.energy.slice(i - pre, i)) < QUIET_OUT : false;
      const fades = pickFades({ beatmatch: true, inStep: true, quietOut, seed });
      // A's tail (its media seconds; it plays them in B's tempo): 2 bars
      // through its EQ / filters (1 if A ends sooner).
      const tail = dropA + TAIL_BARS * aBarLen <= a.duration ? TAIL_BARS * aBarLen : aBarLen;
      const bassSwap = pickBassSwap({ bars: pre, key, fadeIn: fades.fadeIn, dropKind, quietOut, seed });
      const bassBar = bassSwap === 'early' ? i - pre + pre / 4 : bassSwap === 'mid' ? i - pre / 2 : i;
      return {
        kind: 'automix',
        exitAt,
        endAt: dropA + tail,
        inFrom,
        dropAt: b.downbeats[drop],
        inDelay: 0,
        preroll: 0,
        inLevel: PRE_LEVEL,
        rate: ratio,
        outRate: 1,
        bars: pre,
        ...fades,
        cut: false,
        reverbFrom: dropA - exitAt,
        length: dropA + tail - exitAt,
        swapAt: dropA - exitAt,
        bassAt: a.downbeats[bassBar] - exitAt,
        bassSwap,
        tailLevel: TAIL_LEVEL,
        reverbLevel: 1,
        dropKind,
        key,
        barRatio: k,
        beatmatch: true,
      };
    }
  }

  // Filter blend: up to FILTER_BARS of B's bars before its drop (clashing
  // keys: CLASH_LEAD_BARS, quieter), at their own tempos through complementary
  // filters, B's drop on A's phrase start.
  const bFirst = b.downbeats[first];
  const bBar = drop + 1 < b.downbeats.length ? b.downbeats[drop + 1] - b.downbeats[drop] : 2;
  const clash = key === 'clash';
  const lead = Math.max(
    0,
    Math.min((clash ? CLASH_LEAD_BARS : FILTER_BARS) * bBar, b.downbeats[drop] - Math.min(bFirst, b.contentStart)),
  );
  const aBar = (60 / (a.endBpm || a.bpm)) * a.beatsPerBar;
  // A filters out over at least one of its bars, even when B has less lead-in (B then starts later).
  const build = Math.max(lead, aBar);
  const i = swapIndex(a, Math.ceil(build / aBar - 1e-6));
  if (i === null) return { kind: 'none', reason: 'noRoom' };
  const dropA = a.downbeats[i];
  // A's dry signal stops on the drop; from its last bar it goes into the reverb, whose tail rings on.
  const tail = REVERB_CUT_SEC;
  const fades = pickFades({ beatmatch: false, inStep: false, quietOut: false, seed });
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
    inLevel: clash ? CLASH_IN_LEVEL : FILTER_IN_LEVEL,
    dropAt: b.downbeats[drop],
    rate: 1,
    outRate: 1,
    bars: 0,
    ...fades,
    cut: true,
    reverbFrom: Math.max(0, build - aBar),
    length: build + tail,
    swapAt: build,
    bassAt: build,
    bassSwap: 'drop',
    // A already dipped to FILTER_OUT_LEVEL over the build and is cut on the drop.
    tailLevel: FILTER_OUT_LEVEL,
    reverbLevel: clash ? CLASH_REVERB_LEVEL : 1,
    dropKind,
    key,
    barRatio: 1,
    beatmatch: false,
    why: clash ? 'key' : 'k' in match ? 'noRoom' : match.reason,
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
      outgoing.push({
        param: 'highpass',
        // Not beat-matched: harder (its kick must be gone before B's comes in).
        points: beatmatch ? [[0, 20], [s, 350], [e, 3000]] : [[0, 20], [s, 700], [e, 1500]],
      });
      break;
    case 'sweepLow':
      outgoing.push({
        param: 'lowpass',
        points: beatmatch ? [[0, 20000], [s, 1200], [e, 300]] : [[0, 20000], [s, 700], [e, 300]],
      });
      break;
    case 'fade':
      outgoing.push({ param: 'high', points: [[0, 0], [s, 0], [e, -12]] });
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
      incoming.push({
        param: 'lowpass',
        points: beatmatch ? [[0, 500], [s, 4000], [open, 20000]] : [[0, 300], [s, 2000], [open, 20000]],
      });
      break;
    case 'bass':
      break;
  }
  return {
    outgoing,
    incoming,
    // Its own high-pass pair, whatever the entry (a high-pass entry opens on the drop anyway).
    inBassCut: true,
    // Always: a low-passed A kept its bass under B's (two bass lines over the tail).
    outBassCut: true,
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
