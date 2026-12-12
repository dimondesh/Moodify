// Guards the AutoMix plan (mobile phase 7b), "mix into the drop": the drop
// lands on the phrase where A's outro starts and on B's drop (first energy
// jump in its opening, else its body; a hot opening is pushed to its next
// phrase). B's 4-8 bars before it run under A and A stays up to 4 bars after
// it, beat-matched whatever the keys (clashing keys once turned almost every
// pair into a short filter cut); both tempos meet half way on the drop and B drifts back after,
// the last bar of it without bass; the two never add up louder than one track; the bar map follows both grids; A's reverb
// rises over its last bar. Only missing / broken grids, other meters and
// tempos > 30% apart get a filter blend; only missing data refuses.
// Run from the repo root: node mobile/src/player/automix.selfcheck.mjs  (Node >= 23.5)
import assert from 'node:assert/strict';

const { planAutoMix, keyMatch, blendCurves, blendFilters, levelCurves, dropIndex, dropPoint, pairSeed, pickFades, pickBassSwap, pickBars, stretchLead, STRETCH_EDGE_LAG_SEC, PRE_LEVEL, FILTER_IN_LEVEL, FILTER_OUT_LEVEL, TAIL_LEVEL, CLASH_TAIL_LEVEL, PREROLL_SEC, MAX_STRETCH, MAX_MEET, wallTime, outgoingRate, syncedPosition, BASS_LEAD_LEVEL, REVERB_CUT_SEC, plainCurves, CUT_TAIL_SEC } =
  await import('./automix.ts');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

/**
 * A regular track: `bpm`, 4/4, music from `start` for `bars` bars, phrases
 * every 8 bars, intro / outro of `introBars` / `outroBars`; energy per bar:
 * `introLevel` in the intro, 0.85 in the body, 0.3 in the outro.
 */
function track({ bpm = 124, bars = 96, start = 0.5, introBars = 16, outroBars = 16, camelot = '8A', tail = 4, stable = true, beatsPerBar = 4, introLevel = 0.45, gridAgreement = undefined } = {}) {
  const bar = (60 / bpm) * beatsPerBar;
  const downbeats = Array.from({ length: bars + 1 }, (_, i) => start + i * bar);
  const phrases = downbeats.filter((_, i) => i % 8 === 0 && i < bars);
  const energy = Array.from({ length: bars }, (_, i) => (i < introBars ? introLevel : i >= bars - outroBars ? 0.3 : 0.85));
  return {
    duration: start + bars * bar + tail,
    bpm,
    beatsPerBar,
    startBpm: bpm,
    startStable: stable,
    endBpm: bpm,
    endStable: stable,
    gridAgreement,
    downbeats,
    phrases,
    introEnd: downbeats[introBars],
    outroStart: downbeats[bars - outroBars],
    contentStart: start,
    contentEnd: downbeats[bars],
    energy,
    camelot,
  };
}
const bar = (bpm) => 240 / bpm;

// Camelot.
assert.equal(keyMatch('8A', '8A'), 'same');
assert.equal(keyMatch('8A', '8B'), 'close');
assert.equal(keyMatch('8A', '9A'), 'close');
assert.equal(keyMatch('12B', '1B'), 'close'); // the wheel wraps
assert.equal(keyMatch('8A', '10A'), 'clash');
assert.equal(keyMatch('8A', '9B'), 'clash');
assert.equal(keyMatch(null, '9B'), 'unknown');

// Drop: the energy jump at the end of the intro; without energy, introEnd.
{
  const b = track({ introBars: 16 });
  assert.equal(dropIndex(b), 16);
  assert.equal(dropIndex({ ...b, energy: undefined, introEnd: b.downbeats[8] }), 8);
  // A jump on a half phrase counts too.
  assert.equal(dropIndex(track({ introBars: 4 })), 4);
  // No intro (opens at full): B drops from its first downbeat.
  // Opens at full (no intro): never its first bar; pushed to its first half-phrase so its opening comes in under A.
  assert.deepEqual(dropPoint(track({ introBars: 0 })), { i: 4, kind: 'pushed' });
  assert.deepEqual(dropPoint(track({ introBars: 16 })), { i: 16, kind: 'drop' });
}

// Plain pair: the drop lands where A's outro starts, 8 bars of B's lead-in under A (4 last under 9 s), A gone 4 bars after.
{
  const a = track({ bpm: 124 });
  const b = track({ bpm: 124 });
  const p = planAutoMix(a, b);
  assert.equal(p.kind, 'automix');
  assert.equal(p.bars, 8);
  assert.equal(p.beatmatch, true);
  near(p.exitAt + p.swapAt, a.outroStart);
  near(p.exitAt, a.downbeats[72]);
  near(p.dropAt, b.downbeats[16]);
  near(p.inFrom, b.downbeats[8]);
  near(p.rate, 1);
  near(p.outRate, 1);
  near(p.swapAt, 8 * bar(124), 1e-9);
  assert.equal(p.fadeOut, 'eq'); // seed 0, in step, A loud
  assert.equal(p.fadeIn, 'bass'); // seed 0: entries combine freely with exits
  near(p.length, 12 * bar(124), 1e-9); // + 4 bars of A's tail
  near(p.reverbFrom, p.length - bar(124), 1e-9); // the last of them dissolves into the reverb
  near(p.endAt, a.outroStart + 4 * bar(124), 1e-9);
  near(p.rampFrom, p.swapAt); // same tempo: nothing to ramp
  near(p.outBassAt, p.bassAt - bar(124), 1e-9); // a bar without bass before the drop
  assert.equal(p.key, 'same');
}
// A already quiet over the build → a long plain fade.
{
  const a = { ...track(), energy: track().energy.map((e, i) => (i >= 70 ? 0.2 : e)) };
  assert.equal(planAutoMix(a, track()).fadeOut, 'fade');
}

// Fades: in step → A's exit (eq / sweepHigh / sweepLow) and B's entry (bass / eq / highpass / lowpass)
// combine freely, all 12 pairs; not beat-matched → reverb out, high-pass in; quiet A → fade with any entry.
{
  const base = { beatmatch: true, quietOut: false };
  const combos = new Set(Array.from({ length: 12 }, (_, seed) => {
    const f = pickFades({ ...base, seed });
    return `${f.fadeOut}/${f.fadeIn}`;
  }));
  assert.equal(combos.size, 12);
  const quietIns = new Set(Array.from({ length: 12 }, (_, seed) => pickFades({ ...base, quietOut: true, seed })));
  for (const f of quietIns) assert.equal(f.fadeOut, 'fade');
  assert.equal(new Set([...quietIns].map((f) => f.fadeIn)).size, 4);
  // Not beat-matched: complementary filters, so only one kick is heard.
  assert.deepEqual(pickFades({ ...base, beatmatch: false, seed: 0 }), { fadeOut: 'sweepHigh', fadeIn: 'lowpass' });
  assert.deepEqual(pickFades({ ...base, beatmatch: false, seed: 5 }), { fadeOut: 'sweepLow', fadeIn: 'highpass' });
  assert.equal(pairSeed('a1', 'b2'), pairSeed('a1', 'b2'));
  assert.notEqual(pairSeed('a1', 'b2'), pairSeed('b2', 'a1'));
}

// Quiet lead-in on B → 8 bars.
assert.equal(planAutoMix(track(), track({ introLevel: 0.1 })).bars, 8);

// Clashing keys: still beat-matched, shorter, B thin before the drop and A thin after it.
for (const b of [track({ camelot: '3B' }), track({ introLevel: 0.1, camelot: '3B' }), track({ bpm: 143, camelot: '3B' })]) {
  const a = track({ bpm: 124 });
  for (let seed = 0; seed < 12; seed++) {
    const p = planAutoMix(a, b, seed);
    assert.equal(p.key, 'clash');
    assert.equal(p.beatmatch, true);
    assert.equal(p.bars, 8);
    assert.ok(['eq', 'sweepHigh'].includes(p.fadeOut) && ['eq', 'highpass'].includes(p.fadeIn), `${p.fadeOut}/${p.fadeIn}`);
    assert.equal(p.bassSwap, 'drop');
    near(p.length - p.swapAt, 2 * bar(124), 1e-9);
    near(p.exitAt + p.swapAt, a.outroStart);
  }
}
// Pre-roll: B's deck starts up to half a second before it's heard, silent, never before the blend.
{
  const p = planAutoMix(track({ bpm: 124 }), track({ bpm: 143, beatsPerBar: 3 })); // B's bars are shorter than A's
  assert.equal(p.beatmatch, false);
  const heardAt = p.inDelay + p.preroll;
  assert.ok(heardAt >= 0);
  near(p.preroll, Math.min(PREROLL_SEC, heardAt), 1e-9);
  assert.ok(p.inDelay >= 0);
}
// Beat-matched blends start B quietly with A (no pre-roll).
assert.equal(planAutoMix(track(), track()).preroll, 0);
// Pre-roll on the curve: B silent until it's heard, then where the curve is; B full just after the drop.
{
  const { incoming } = blendCurves(4, 3, 16, FILTER_IN_LEVEL, FILTER_OUT_LEVEL, 3, FILTER_OUT_LEVEL, 3);
  for (const [t, g] of incoming) if (t <= 0.75) assert.equal(g, 0, `B heard at ${t}`);
  const after = incoming.filter(([t]) => t > 0.75 && t < 0.76);
  assert.ok(after.length && after.at(-1)[1] === 1, 'B full on the drop');
  for (let n = 1; n < incoming.length; n++) assert.ok(incoming[n][0] >= incoming[n - 1][0]);
  // Heard before the drop (a lead-in): from the curve's level then.
  const lead = blendCurves(4, 3, 16, FILTER_IN_LEVEL, FILTER_OUT_LEVEL, 3, FILTER_OUT_LEVEL, 1.5);
  const at = lead.incoming.find(([t]) => t > 0.375);
  assert.ok(at[1] > 0.3 && at[1] < FILTER_IN_LEVEL, `B at ${at[1]} when it's heard`);
}
assert.equal(planAutoMix(track(), track()).reverbLevel, 1);

// Tempo: B starts at A's, both meet half way on the drop, B goes back to its own after the blend.
for (const [bpmB, tailBars] of [[122, 4], [134, 4], [112, 2], [150, 2], [160, 2]]) {
  const a = track({ bpm: 128 });
  const b = track({ bpm: bpmB });
  const p = planAutoMix(a, b);
  assert.equal(p.beatmatch, true);
  near(p.rate, 128 / bpmB, 1e-9);
  near(p.tailRate * p.rate, p.meetRate, 1e-9); // in step after the drop
  assert.ok(Math.abs(Math.log(p.meetRate)) <= Math.log(1 + MAX_MEET) + 1e-9);
  if (bpmB < 150) near(p.meetRate, Math.sqrt(p.rate), 1e-9);
  assert.ok(p.returnSec >= 5 && p.returnSec <= 16);
  assert.equal(p.outRate, 1);
  assert.ok(Math.abs(p.tailRate - 1) / (p.swapAt - p.rampFrom) <= 0.0125, 'the ramp is slow');
  near(p.outBassAt, p.swapAt - bar(128), 1e-9); // never longer: the level would sag
  near(p.bassAt, p.swapAt);
  near(p.length - p.swapAt, tailBars * bar(128), 1e-9);
  assert.ok(Math.abs(p.tailRate - 1) / p.swapAt <= 0.02, 'the tempo moves slowly');
  // The wall clock: integrate A's rate, B's is that × rate; both land on the drop together.
  const end = wallTime(p, p.swapAt);
  let aPos = 0;
  let bPos = p.inFrom;
  const dt = 1e-3;
  for (let t = dt / 2; t < end; t += dt) {
    const r = outgoingRate(p, t);
    aPos += r * dt;
    bPos += r * p.rate * dt;
    if (Math.abs(aPos - (p.rampFrom + p.swapAt) / 2) < dt / 2) near(wallTime(p, aPos), t + dt / 2, 3e-3);
  }
  near(aPos, p.swapAt, 3e-3);
  near(bPos, p.dropAt, 4e-3);
  near(outgoingRate(p, 0), 1);
  near(outgoingRate(p, end - 1e-9), p.tailRate, 1e-6);
  near(outgoingRate(p, end + 1), p.tailRate);
  near(wallTime(p, p.length) - end, (p.length - p.swapAt) / p.tailRate, 1e-9);
}
// "Бритни Спирс" → "Heartz Of Men": A detected at double its 77 BPM, B at 92.5 with its first bars off by up
// to 160 ms. The 20% gap was closed in 6 s (A ran away) and the beats followed the stray bars.
{
  const a = track({ bpm: 153.85, bars: 104, introBars: 4, outroBars: 4 });
  const clean = track({ bpm: 92.49, bars: 108, introBars: 4 });
  const b = { ...clean, downbeats: clean.downbeats.map((t, i) => (i < 3 ? t + [0, 0.24, 0.16][i] : t)) };
  const p = planAutoMix(a, b);
  assert.equal(p.beatmatch, true);
  assert.equal(p.barRatio, 0.5);
  assert.ok(p.swapAt > 9 && p.swapAt < 16, `build ${p.swapAt}`);
  assert.ok(Math.abs(p.tailRate - 1) < 0.1 && Math.abs(p.meetRate - 1) < 0.1);
  near(p.rate, 153.85 / 2 / 92.49, 1e-3);
  for (const [ta, tb] of p.sync) near(tb - p.dropAt, (ta - p.exitAt - p.swapAt) * p.rate, 1e-3);
}
// A tiny gap switches on the drop (no ramp, the basses may swap early).
near(planAutoMix(track({ bpm: 128 }), track({ bpm: 127 })).rampFrom, 8 * bar(128), 1e-9);
assert.equal(planAutoMix(track({ bpm: 128 }), track({ bpm: 127 })).meetRate, 1);
// Up to MAX_STRETCH beat-matches, more doesn't.
assert.equal(MAX_STRETCH, 0.3);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 154 })).beatmatch, true);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 94 })).beatmatch, true);
assert.equal(planAutoMix(track({ bpm: 100 }), track({ bpm: 143 })).beatmatch, false);
// The bar map: the straight line through jittery downbeats (±10 ms), a drifting grid bar by bar.
{
  const a = track({ bpm: 124 });
  const clean = track({ bpm: 120 });
  const jitter = { ...clean, downbeats: clean.downbeats.map((t, i) => t + (i % 2 ? 0.01 : -0.01)) };
  const p = planAutoMix(a, jitter);
  assert.equal(p.sync.length, p.bars + 4 + 1);
  for (const [n, [ta, tb]] of p.sync.entries()) {
    near(ta, a.downbeats[80 - p.bars + n], 1e-6);
    near(tb, clean.downbeats[16 - p.bars + n], 4e-3);
  }
  const drift = { ...clean, downbeats: clean.downbeats.map((t, i) => t + 0.08 * Math.sin(i / 3)) };
  const q = planAutoMix(a, drift);
  for (const [n, [, tb]] of q.sync.entries()) near(tb, drift.downbeats[16 - q.bars + n], 0.006);
  near(syncedPosition(q.sync, (q.sync[1][0] + q.sync[2][0]) / 2), (q.sync[1][1] + q.sync[2][1]) / 2, 1e-9);
  near(syncedPosition(p.sync, p.sync.at(-1)[0] + bar(124)), p.sync.at(-1)[1] + bar(120), 1e-2); // past its end
}
// Grid not called stable at the edge, but the track agrees with it and the bars are even → used.
assert.equal(planAutoMix(track(), track({ stable: false, gridAgreement: 0.97 })).beatmatch, true);
assert.equal(planAutoMix(track(), track({ stable: false, gridAgreement: 0.5 })).beatmatch, false);

// Build length: 4 / 8 bars for the situation.
{
  assert.equal(pickBars({ lead: 0.2, stretch: 0, seed: 0 }), 8); // quiet lead-in
  assert.equal(pickBars({ lead: 0.9, stretch: 0, seed: 97 }), 4); // loud lead-in
  assert.equal(pickBars({ lead: 0.2, stretch: 0.15, seed: 97 }), 4); // tempos far apart
  assert.equal(pickBars({ lead: 0.2, stretch: 0, clash: true, seed: 97 }), 4);
  for (const lead of [null, 0.45, 0.6]) {
    assert.deepEqual([...new Set([0, 97].map((seed) => pickBars({ lead, stretch: 0, seed })))].sort(), [4, 8]);
  }
  // In a plan: a loud lead-in → 4 bars; it shrinks to what fits before B's drop.
  assert.equal(planAutoMix(track(), track({ introLevel: 0.9, introBars: 16 })).bars, 8); // 4 bars would be under 9 s
  assert.equal(planAutoMix(track({ bpm: 90 }), track({ bpm: 90, introLevel: 0.9, introBars: 16 })).bars, 4);
  assert.equal(planAutoMix(track(), track({ introLevel: 0.1, introBars: 4 })).bars, 4);
}

// Half tempo: B detected at half of A's tempo → ½ B bar per A bar.
{
  const a = track({ bpm: 140 });
  const b = track({ bpm: 70, bars: 60, introBars: 8, outroBars: 8 });
  const p = planAutoMix(a, b);
  assert.equal(p.kind, 'automix');
  assert.equal(p.barRatio, 0.5);
  assert.equal(p.bars, 8); // bars at 140 BPM are short: the build counts in seconds
  near(p.dropAt - p.inFrom, 4 * bar(70), 1e-9);
  near(p.rate, 1, 1e-9);
  for (const [ta, tb] of p.sync) near(tb - p.dropAt, ta - (p.exitAt + p.swapAt), 1e-6);
}

// Not beat-matchable (> 25% apart, unstable, other meter) → a filter blend over 2 of B's bars, B's drop on A's phrase.
for (const [b, why] of [[track({ bpm: 168 }), 'tempo'], [track({ stable: false }), 'unstable'], [track({ beatsPerBar: 3 }), 'meter']]) {
  const a = track({ bpm: 120 });
  const p = planAutoMix(a, b);
  assert.equal(p.kind, 'automix', why);
  assert.equal(p.beatmatch, false);
  assert.equal(p.cut, true);
  assert.ok(['sweepHigh', 'sweepLow'].includes(p.fadeOut));
  assert.equal(p.fadeIn, p.fadeOut === 'sweepHigh' ? 'lowpass' : 'highpass');
  assert.equal(p.why, why);
  assert.equal(p.rate, 1);
  assert.equal(p.outRate, 1);
  near(p.dropAt, b.downbeats[16]);
  const bBar = b.downbeats[17] - b.downbeats[16];
  const build = 4 * bar(120); // at least 7 s of A filtering out
  near(p.dropAt - p.inFrom - p.preroll, 2 * bBar, 1e-9);
  near(p.swapAt, build, 1e-9);
  assert.deepEqual(p.sync, []);
  near(p.exitAt + p.swapAt, a.outroStart); // B's drop on A's phrase start
  // A's dry signal stops on the drop (not a beat after it: that sounded late); its last bar goes into the reverb.
  near(p.length, p.swapAt + REVERB_CUT_SEC, 1e-9);
  near(p.reverbFrom, p.swapAt - bar(120), 1e-9);
}
// A quiet lead-in (no drums to clash) → 4 bars of it.
{
  const b = track({ bpm: 168, introLevel: 0.1 });
  const p = planAutoMix(track({ bpm: 120 }), b);
  assert.equal(p.beatmatch, false);
  near(p.dropAt - p.inFrom - p.preroll, 4 * bar(168), 1e-9);
}
// B opens at full (no intro) over A's quiet outro: its swap moves to its first half-phrase and its 4 opening bars come in under A.
{
  const a = track();
  const b = track({ introBars: 0, start: 0.5 });
  const p = planAutoMix(a, b);
  assert.equal(p.beatmatch, true);
  assert.equal(p.dropKind, 'pushed');
  near(p.dropAt, b.downbeats[4]);
  assert.equal(p.bars, 4);
  near(p.inFrom, b.downbeats[0]);
  near(p.exitAt + p.swapAt, a.outroStart);
}
// B opens at full, A at full to its very end (Spotify, "Общество Мертвых Поэтов" → "Оторву Руки"): 1 + 1 bars, ~3 s,
// from B's first, low-passes, the basses swap in the middle; whatever the keys.
for (const camelot of ['8A', '3B']) {
  const a = track({ bpm: 155, outroBars: 0, tail: 0 });
  const b = track({ bpm: 157, introBars: 0, start: 0.02, camelot });
  const p = planAutoMix(a, b);
  assert.deepEqual([p.fadeOut, p.fadeIn, p.dropKind, p.beatmatch, p.bars], ['overlapLow', 'overlapLow', 'first', true, 1]);
  near(p.inFrom, b.downbeats[0], 1e-6);
  near(p.dropAt, b.downbeats[1], 1e-6);
  near(p.swapAt, bar(155), 1e-6);
  near(p.length, 2 * bar(155), 1e-6);
  near(p.bassAt, p.swapAt);
  near(p.outBassAt, p.swapAt);
  near(p.exitAt, a.downbeats[92], 1e-6); // the latest half-phrase it fits after
  assert.equal(p.sync.length, 3);
  assert.equal(p.reverbLevel, 0);
}
// The last half-phrase starts less than 4 bars before A's last downbeat: still used.
{
  const a = track({ bpm: 155, bars: 95, outroBars: 0, tail: 0 });
  const p = planAutoMix(a, track({ bpm: 157, introBars: 0, start: 0.02 }));
  assert.equal(p.fadeOut, 'overlapLow');
  near(p.exitAt, a.downbeats[92], 1e-6);
}
// B opens at full, A ends by itself (Spotify, "ДИНАСТИЯ" → "8 миля"): from the bar after its last loud one, high-passes, the tempos meet.
const ending = (o) => {
  const t = track({ outroBars: 0, tail: 0, ...o });
  return { ...t, contentEnd: t.downbeats[95] + 0.9, energy: t.energy.map((e, i) => (i >= 94 ? [0.15, 0][i - 94] : e)), phrases: [...t.phrases, t.downbeats[95]] };
};
{
  const a = ending({ bpm: 155 });
  const b = track({ bpm: 150, introBars: 0, start: 0.02 });
  const p = planAutoMix(a, b);
  assert.deepEqual([p.fadeOut, p.fadeIn, p.beatmatch], ['overlapHigh', 'overlapHigh', true]);
  near(p.inFrom, 0.02, 1e-6);
  near(p.exitAt, a.downbeats[94], 1e-6);
  near(p.length, 2 * bar(155), 1e-6);
  near(p.tailRate * p.rate, p.meetRate, 1e-6);
  near(p.meetRate, Math.sqrt(155 / 150), 1e-6);
}
// Slow tracks: one bar either side is long enough. The tempo never moves faster than MAX_TEMPO_SLEW.
for (const [x, y, bars] of [[75, 75, 1], [100, 105, 1], [160, 152, 1], [180, 180, 2]]) {
  const p = planAutoMix(ending({ bpm: x }), track({ bpm: y, introBars: 0, start: 0.02 }));
  assert.equal(p.fadeOut, 'overlapHigh', `${x} → ${y}`);
  assert.equal(p.bars, bars);
  assert.ok(p.length < 7 && Math.abs(p.tailRate - 1) / p.swapAt <= 0.02, `${x} → ${y}`);
}
// Tempos apart: no overlap; A ended → B starts at full on A's phrase end, from its very first sample.
{
  const a = ending({ bpm: 100 });
  const b = track({ bpm: 143, introBars: 0, start: 0.2 });
  b.contentStart = 0;
  const p = planAutoMix(a, b);
  assert.deepEqual([p.fadeOut, p.fadeIn, p.beatmatch, p.dropKind], ['cut', 'cut', false, 'first']);
  near(p.inFrom, 0);
  near(p.exitAt + p.swapAt, a.downbeats[95], 1e-6);
  near(p.dropAt, 0.2);
  near(p.length, 0.2 + CUT_TAIL_SEC, 1e-6);
  // A that plays at full to its end keeps the filter blend.
  assert.equal(planAutoMix(track({ bpm: 100, outroBars: 0, tail: 0 }), b).cut, true);
  assert.notEqual(planAutoMix(track({ bpm: 100, outroBars: 0, tail: 0 }), b).fadeOut, 'cut');
}
// Their curves: ascending, B at full by the swap and at the end, A gone at the end; no level over one track.
for (const fade of ['overlapLow', 'overlapHigh']) {
  const fl = blendFilters(fade, fade, true, 6, 3);
  const lv = levelCurves(plainCurves('overlap', 6, 3), fl, { length: 6, bassIn: 3, bassOut: 3, reverbFrom: 6, reverbLevel: 0 });
  near(lv.outgoing[0][1], 1);
  near(lv.outgoing.at(-1)[1], 0, 1e-9);
  near(lv.incoming.at(-1)[1], 1);
  assert.ok(lv.outgoing.find(([t]) => t * 6 > 2.5)[1] > 0.6, `${fade}: A holds until the swap`);
  for (const c of [lv.incoming, lv.outgoing]) for (let n = 1; n < c.length; n++) assert.ok(c[n][0] > c[n - 1][0]);
  for (const lane of [...fl.incoming, ...fl.outgoing]) for (let n = 1; n < lane.points.length; n++) assert.ok(lane.points[n][0] > lane.points[n - 1][0]);
}
for (const swap of [0, 0.02, 1.5]) {
  const c = plainCurves('cut', swap + CUT_TAIL_SEC, swap);
  assert.ok(c.incoming.every(([, g]) => g === 1));
  near(c.outgoing.at(-1)[1], 0);
  near(c.outgoing.at(-1)[0], 1, 1e-9);
  for (let n = 1; n < c.outgoing.length; n++) assert.ok(c.outgoing[n][0] > c.outgoing[n - 1][0]);
}

// A's tail: steps down as B hits (TAIL_LEVEL), beat-matched; filter blends keep their dip.
{
  const loud = { ...track(), energy: track().energy.map((e) => Math.max(e, 0.6)) };
  assert.equal(planAutoMix(loud, track()).tailLevel, TAIL_LEVEL);
  assert.equal(planAutoMix(loud, track({ camelot: '3B' })).tailLevel, CLASH_TAIL_LEVEL);
  assert.equal(planAutoMix(track(), track()).tailLevel, 1); // its outro is quiet by itself
  assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 168 })).tailLevel, FILTER_OUT_LEVEL);
  // Never past the end of A's music: fewer bars.
  const short = track({ outroBars: 2 });
  const p = planAutoMix(short, track());
  assert.ok(p.endAt <= short.contentEnd + 0.5);
}

// Bass swap: early / mid / drop, on A's downbeats inside the build; short builds, clashing keys and a high-passed B on the drop.
{
  const base = { bars: 4, key: 'same', fadeIn: 'eq', dropKind: 'body', quietOut: false, ramp: false };
  const all = new Set(Array.from({ length: 200 }, (_, seed) => pickBassSwap({ ...base, seed })));
  assert.deepEqual([...all].sort(), ['drop', 'early', 'mid']);
  const quiet = new Set(Array.from({ length: 200 }, (_, seed) => pickBassSwap({ ...base, quietOut: true, seed })));
  assert.deepEqual([...quiet].sort(), ['early', 'mid']);
  for (let seed = 0; seed < 100; seed++) {
    assert.equal(pickBassSwap({ ...base, bars: 2, seed }), 'drop');
    assert.equal(pickBassSwap({ ...base, key: 'clash', seed }), 'drop');
    assert.equal(pickBassSwap({ ...base, ramp: true, seed }), 'drop');
    assert.equal(pickBassSwap({ ...base, fadeIn: 'highpass', seed }), 'drop');
  }
  const seen = new Set();
  for (let seed = 0; seed < 400; seed++) {
    const a = track();
    const b = track({ introLevel: seed % 2 ? 0.45 : 0.1 });
    const p = planAutoMix(a, seed % 3 ? b : { ...b, energy: undefined }, seed);
    seen.add(p.bassSwap);
    assert.ok(p.bassAt > 0 && p.bassAt <= p.swapAt + 1e-9);
    assert.ok(a.downbeats.some((d) => Math.abs(d - (p.exitAt + p.bassAt)) < 1e-9), 'bass swap on a downbeat');
    const want = { early: p.bars / 4, mid: p.bars / 2, drop: p.bars }[p.bassSwap];
    near(p.bassAt, (want * p.swapAt) / p.bars, 1e-9);
    if (p.fadeIn === 'highpass') assert.equal(p.bassSwap, 'drop');
  }
  assert.deepEqual([...seen].sort(), ['drop', 'early', 'mid']);
}
// Beat-matched blends start B with A.
assert.equal(planAutoMix(track(), track()).inDelay, 0);
// B's level under A: PRE_LEVEL / FILTER_IN_LEVEL.
assert.equal(planAutoMix(track(), track()).inLevel, PRE_LEVEL);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 168 })).inLevel, FILTER_IN_LEVEL);
assert.deepEqual(planAutoMix(null, track()), { kind: 'none', reason: 'noData' });
assert.deepEqual(planAutoMix(track(), { ...track(), downbeats: [1, 2] }), { kind: 'none', reason: 'noData' });
assert.equal(planAutoMix(track(), { ...track(), phrases: [] }).kind, 'automix'); // B's phrases aren't needed

// No outro: the latest phrase that fits before A's music ends.
{
  const a = track({ outroBars: 0 });
  const p = planAutoMix(a, track());
  near(p.exitAt + p.swapAt, a.downbeats[88]);
}

// Never in A's first half: a "long outro" that starts early is not taken.
{
  const a = track({ outroBars: 80 });
  const p = planAutoMix(a, track());
  assert.ok(p.exitAt >= a.duration / 2, `exit ${p.exitAt} in the first half`);
}

// B too short to play on after its drop.
assert.deepEqual(planAutoMix(track(), track({ bars: 24, introBars: 16, outroBars: 0 })), { kind: 'none', reason: 'noRoom' });

// Curves: B up to PRE_LEVEL by the drop, full on it; A full until the drop, gone at the end.
{
  const { incoming, outgoing } = blendCurves(10, 8);
  near(incoming[0][1], 0);
  const before = incoming.find(([t]) => Math.abs(t - 0.8) < 1e-9);
  near(before[1], PRE_LEVEL);
  const after = incoming.find(([t]) => t > 0.8);
  near(after[1], 1);
  assert.ok(after[0] - 0.8 < 0.01);
  near(outgoing.find(([t]) => Math.abs(t - 0.8) < 1e-9)[1], 1);
  near(outgoing[outgoing.length - 1][1], 0, 1e-9);
  for (let n = 1; n < incoming.length; n++) assert.ok(incoming[n][0] > incoming[n - 1][0] || n === incoming.length - 1);
  // No build: B at full from the start.
  const now = blendCurves(0.5, 0);
  near(now.incoming[0][1], 1);
  // Filter blend: B to FILTER_IN_LEVEL, A dips to FILTER_OUT_LEVEL by the drop.
  const f = blendCurves(4, 3, 16, FILTER_IN_LEVEL, FILTER_OUT_LEVEL);
  near(f.incoming.find(([t]) => Math.abs(t - 0.75) < 1e-9)[1], FILTER_IN_LEVEL);
  const outAtDrop = f.outgoing.filter(([t]) => Math.abs(t - 0.75) < 1e-9);
  near(outAtDrop[0][1], FILTER_OUT_LEVEL);
  near(f.outgoing[f.outgoing.length - 1][1], 0, 1e-9);
  for (let n = 1; n < f.outgoing.length; n++) assert.ok(f.outgoing[n][0] >= f.outgoing[n - 1][0]);
}

// Tail level: A steps down to it with B's hit, then falls; an early bass swap brings B up by then.
{
  const { incoming, outgoing } = blendCurves(10, 8, 16, PRE_LEVEL, 1, 2, TAIL_LEVEL);
  near(outgoing.find(([t]) => Math.abs(t - 0.8) < 1e-9)[1], 1);
  const hit = outgoing.find(([t]) => t > 0.8);
  near(hit[1], TAIL_LEVEL);
  assert.ok(hit[0] - 0.8 < 0.01);
  near(outgoing.at(-1)[1], 0, 1e-9);
  near(incoming.find(([t]) => Math.abs(t - 0.2) < 1e-9)[1], PRE_LEVEL); // full pre level by the bass swap
  near(incoming.find(([t]) => Math.abs(t - 0.8) < 1e-9)[1], BASS_LEAD_LEVEL);
  for (const c of [incoming, outgoing]) for (let n = 1; n < c.length; n++) assert.ok(c[n][0] >= c[n - 1][0]);
}

// EQ / filter lanes: times inside the blend and ascending; frequencies positive; B ends flat after the drop;
// A ends thinned, muffled or with its highs down (no full-range tail).
for (const fadeOut of ['eq', 'sweepHigh', 'sweepLow', 'fade']) {
  for (const fadeIn of ['bass', 'eq', 'highpass', 'lowpass']) {
    for (const [bm, clash] of [[true, false], [true, true], [false, false]]) {
      const fl = blendFilters(fadeIn, fadeOut, bm, 10, 8, clash);
      for (const lane of [...fl.outgoing, ...fl.incoming]) {
        lane.points.forEach(([t, v], n) => {
          assert.ok(t >= 0 && t <= 10, `${fadeOut}/${fadeIn} t ${t}`);
          if (lane.param === 'highpass' || lane.param === 'lowpass') assert.ok(v > 0);
          if (n) assert.ok(t > lane.points[n - 1][0], `${fadeOut}/${fadeIn} ${lane.param} times ascend`);
        });
      }
      const rest = { highpass: 10, lowpass: 20000, mid: 0, high: 0 };
      for (const lane of fl.incoming) {
        const [t, v] = lane.points.at(-1);
        assert.equal(v, rest[lane.param], `${fadeIn} ${lane.param} ends flat`);
        assert.ok(t <= 8.05);
      }
      const ends = Object.fromEntries(fl.outgoing.map((l) => [l.param, l.points.at(-1)[1]]));
      assert.ok(
        (ends.highpass ?? 0) >= 400 || (ends.lowpass ?? 99999) <= 400 || (ends.high ?? 0) <= -12,
        `${fadeOut}: A's tail is filtered`,
      );
    }
  }
}
// Every blend works the EQs on both sides.
for (const fadeOut of ['eq', 'sweepHigh', 'sweepLow', 'fade']) {
  for (const fadeIn of ['bass', 'eq', 'highpass', 'lowpass']) {
    const fl = blendFilters(fadeIn, fadeOut, true, 10, 8);
    assert.ok(fl.outgoing.length && fl.incoming.length, `${fadeOut}/${fadeIn}`);
  }
}

// Loudness: two full tracks never add up past one; B still hits near full on the drop and ends at full.
for (const fadeOut of ['eq', 'sweepHigh', 'sweepLow', 'fade']) {
  for (const fadeIn of ['bass', 'eq', 'highpass', 'lowpass']) {
    const raw = blendCurves(16, 8, 16, PRE_LEVEL, 1, 8, TAIL_LEVEL);
    const fl = blendFilters(fadeIn, fadeOut, true, 16, 8);
    const lv = levelCurves(raw, fl, { length: 16, bassIn: 8, bassOut: 6, reverbFrom: 14, reverbLevel: 1 });
    near(lv.outgoing[0][1], 1);
    near(lv.incoming.at(-1)[1], 1);
    near(lv.outgoing.at(-1)[1], 0, 1e-9);
    const hit = lv.incoming.find(([t]) => t * 16 > 8.02)[1];
    assert.ok(hit > 0.72 && hit <= 1, `${fadeOut}/${fadeIn} hit ${hit}`);
    for (const c of [lv.incoming, lv.outgoing]) for (let n = 1; n < c.length; n++) assert.ok(c[n][0] > c[n - 1][0]);
  }
}
{
  // Unfiltered, both at full: each down to ~0.65 (power 1 with a little correlation).
  const both = { incoming: [[0, 1], [1, 1]], outgoing: [[0, 1], [1, 1]] };
  const lv = levelCurves(both, { incoming: [], outgoing: [] }, { length: 10, bassIn: 0, bassOut: 10, reverbFrom: 10, reverbLevel: 1 });
  near(lv.outgoing[16][1], 1 / Math.sqrt(2.4), 1e-3);
}

// Stretch lead: none at 1, grows with the speed-up until the window edge, small when slowing down.
assert.equal(stretchLead(1, 15), 0);
near(stretchLead(1.001, 10), 0.01);
assert.equal(stretchLead(1.04, 15), STRETCH_EDGE_LAG_SEC);
near(stretchLead(0.95, 15), 0.002);

console.log('automix selfcheck: ok');
