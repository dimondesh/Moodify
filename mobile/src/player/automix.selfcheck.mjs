// Also: B never swaps in on its first bars (a hot opening plays under A as the
// build), A steps down as B hits, the basses swap early / mid-way / on the drop,
// a low-passed A loses its bass too, a `reverb` out cuts A on the drop, and A's
// tail goes into a reverb (from its last bar, or from the drop).
// Guards the AutoMix plan (mobile phase 7b), "mix into the drop": the drop
// lands on the phrase where A's outro starts and on B's drop (first energy
// jump in its opening, else its body); B's bars before the drop run under A
// (4 bars, 8 over a quiet lead-in; clashing keys: none, A leaves alone), A leaves over one bar
// after the drop through a rising high-pass (half a bar when the tempos
// differ: B takes its own tempo on the drop, A is never stretched); styles (bass swap / high-pass /
// low-pass) rotate by pair, clashing keys only the filters; B plays the build
// stretched to A's tempo (half/double tempo too); unstable or distant (> 10%) tempos,
// other meters or no room before the drop get a filter blend over up to 2 of
// B's bars; only missing data refuses (→ crossfade).
// Run from the repo root: node mobile/src/player/automix.selfcheck.mjs  (Node >= 23.5)
import assert from 'node:assert/strict';

const { planAutoMix, keyMatch, blendCurves, blendFilters, dropIndex, dropPoint, pairSeed, pickFades, pickBassSwap, pickBars, stretchLead, STRETCH_EDGE_LAG_SEC, PRE_LEVEL, FILTER_IN_LEVEL, FILTER_OUT_LEVEL, TAIL_LEVEL, CLASH_REVERB_LEVEL, CLASH_IN_LEVEL, PREROLL_SEC, BASS_LEAD_LEVEL, REVERB_CUT_SEC } =
  await import('./automix.ts');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

/**
 * A regular track: `bpm`, 4/4, music from `start` for `bars` bars, phrases
 * every 8 bars, intro / outro of `introBars` / `outroBars`; energy per bar:
 * `introLevel` in the intro, 0.85 in the body, 0.3 in the outro.
 */
function track({ bpm = 124, bars = 96, start = 0.5, introBars = 16, outroBars = 16, camelot = '8A', tail = 4, stable = true, beatsPerBar = 4, introLevel = 0.45 } = {}) {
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

// Plain pair: the drop lands where A's outro starts, 4 bars of B's lead-in under A, A gone a beat after.
{
  const a = track({ bpm: 124 });
  const b = track({ bpm: 124 });
  const p = planAutoMix(a, b);
  assert.equal(p.kind, 'automix');
  assert.equal(p.bars, 4);
  assert.equal(p.beatmatch, true);
  near(p.exitAt + p.swapAt, a.outroStart);
  near(p.exitAt, a.downbeats[76]);
  near(p.dropAt, b.downbeats[16]);
  near(p.inFrom, b.downbeats[12]);
  near(p.rate, 1);
  near(p.outRate, 1);
  near(p.swapAt, 4 * bar(124), 1e-9);
  assert.equal(p.fadeOut, 'eq'); // seed 0, in step, A loud
  assert.equal(p.fadeIn, 'bass'); // seed 0: entries combine freely with exits
  near(p.reverbFrom, p.swapAt); // A's tail goes into the reverb from the drop
  near(p.length, 6 * bar(124), 1e-9); // + 2 bars of A's tail
  near(p.endAt, a.outroStart + 2 * bar(124), 1e-9);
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
  const base = { beatmatch: true, inStep: true, quietOut: false };
  const combos = new Set(Array.from({ length: 12 }, (_, seed) => {
    const f = pickFades({ ...base, seed });
    return `${f.fadeOut}/${f.fadeIn}`;
  }));
  assert.equal(combos.size, 12);
  const quietIns = new Set(Array.from({ length: 12 }, (_, seed) => pickFades({ ...base, quietOut: true, seed })));
  for (const f of quietIns) assert.equal(f.fadeOut, 'fade');
  assert.equal(new Set([...quietIns].map((f) => f.fadeIn)).size, 4);
  // Not beat-matched: complementary filters, so only one kick is heard.
  assert.deepEqual(pickFades({ ...base, inStep: false, seed: 0 }), { fadeOut: 'sweepHigh', fadeIn: 'lowpass' });
  assert.deepEqual(pickFades({ ...base, beatmatch: false, inStep: false, seed: 5 }), { fadeOut: 'sweepLow', fadeIn: 'highpass' });
  assert.equal(pairSeed('a1', 'b2'), pairSeed('a1', 'b2'));
  assert.notEqual(pairSeed('a1', 'b2'), pairSeed('b2', 'a1'));
}

// Quiet lead-in on B → 8 bars.
assert.equal(planAutoMix(track(), track({ introLevel: 0.1 })).bars, 8);

// Clashing keys: a short filter blend. One quiet bar of B before its drop through one filter while A
// leaves through the complementary one; A is cut on B's drop into a quieter reverb, on A's phrase.
for (const b of [track({ camelot: '3B' }), track({ introLevel: 0.1, camelot: '3B' }), track({ bpm: 143, camelot: '3B' })]) {
  const a = track({ bpm: 124 });
  const p = planAutoMix(a, b);
  assert.equal(p.kind, 'automix');
  assert.equal(p.why, 'key');
  assert.equal(p.beatmatch, false);
  assert.equal(p.cut, true);
  assert.equal(p.bars, 0);
  assert.ok(
    (p.fadeOut === 'sweepHigh' && p.fadeIn === 'lowpass') || (p.fadeOut === 'sweepLow' && p.fadeIn === 'highpass'),
    `${p.fadeOut}/${p.fadeIn}`,
  );
  const bBar = b.downbeats[17] - b.downbeats[16];
  near(p.dropAt - (p.inFrom + p.preroll), bBar, 1e-9); // one bar of B heard before its drop
  near(p.swapAt, bar(124), 1e-9); // A filters out over its last bar
  near(p.inDelay + p.preroll, p.swapAt - bBar, 1e-9);
  near(p.length, p.swapAt + REVERB_CUT_SEC, 1e-9);
  near(p.exitAt + p.swapAt, a.outroStart);
  assert.equal(p.inLevel, CLASH_IN_LEVEL);
  assert.equal(p.reverbLevel, CLASH_REVERB_LEVEL);
  assert.equal(p.rate, 1);
}
// Pre-roll: B's deck starts up to half a second before it's heard, silent, never before the blend.
{
  const p = planAutoMix(track({ bpm: 124 }), track({ bpm: 143, camelot: '3B' })); // B's bar is shorter than A's
  const heardAt = p.inDelay + p.preroll;
  assert.ok(heardAt > 0);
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

// Tempo: B slower → B plays the build sped up to A's tempo, A is never stretched; B's drop lands on A's phrase.
{
  const a = track({ bpm: 128 });
  const b = track({ bpm: 122 });
  const p = planAutoMix(a, b);
  assert.equal(p.kind, 'automix');
  near(p.rate, 128 / 122, 1e-9);
  assert.equal(p.outRate, 1);
  // A's build bars last exactly as long as B's at rate.
  near(p.swapAt, (p.dropAt - p.inFrom) / p.rate, 1e-9);
  // Tempos 5% apart: A's tail still goes through EQ / filters (the engine plays it in B's tempo), 2 of its bars.
  assert.notEqual(p.fadeOut, 'reverb');
  near(p.length - p.swapAt, 2 * bar(128), 1e-9);
}
// ±20 BPM beat-matches (like Spotify), 21 doesn't; and never more than 20% (slow tracks).
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 140 })).beatmatch, true);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 101 })).beatmatch, true);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 141 })).beatmatch, false);
assert.equal(planAutoMix(track({ bpm: 80 }), track({ bpm: 95 })).beatmatch, true); // 15 BPM, 16%
assert.equal(planAutoMix(track({ bpm: 80 }), track({ bpm: 99 })).beatmatch, false); // 19 BPM but 21%
{
  // Far apart: a 2-bar build, B stretched to A's tempo all the same.
  const p = planAutoMix(track({ bpm: 120 }), track({ bpm: 138 }));
  assert.equal(p.bars, 2);
  near(p.rate, 120 / 138, 1e-9);
}

// Build length: 2 / 4 / 8 bars for the situation.
{
  assert.equal(pickBars({ lead: 0.2, stretch: 0, seed: 0 }), 8); // quiet lead-in
  assert.equal(pickBars({ lead: 0.9, stretch: 0, seed: 0 }), 2); // loud lead-in
  assert.equal(pickBars({ lead: 0.2, stretch: 0.1, seed: 0 }), 2); // tempos far apart
  assert.equal(pickBars({ lead: null, stretch: 0, seed: 0 }), 4);
  assert.deepEqual([...new Set([0, 97].map((seed) => pickBars({ lead: 0.45, stretch: 0, seed })))].sort(), [4, 8]);
  assert.deepEqual([...new Set([0, 97].map((seed) => pickBars({ lead: 0.6, stretch: 0, seed })))].sort(), [2, 4]);
  // In a plan: a loud lead-in → 2 bars; in between, 4 or 8 by pair; it shrinks to what fits before B's drop.
  assert.equal(planAutoMix(track(), track({ introLevel: 0.9, introBars: 16 })).bars, 2);
  assert.deepEqual([...new Set([0, 97].map((seed) => planAutoMix(track(), track(), seed).bars))].sort(), [4, 8]);
  assert.equal(planAutoMix(track(), track({ introLevel: 0.1, introBars: 4 })).bars, 4);
}

// Half tempo: B detected at half of A's tempo → ½ B bar per A bar.
{
  const a = track({ bpm: 140 });
  const b = track({ bpm: 70, bars: 60, introBars: 8, outroBars: 8 });
  const p = planAutoMix(a, b);
  assert.equal(p.kind, 'automix');
  assert.equal(p.barRatio, 0.5);
  assert.equal(p.bars, 4);
  near(p.dropAt - p.inFrom, 2 * bar(70), 1e-9);
}

// Not beat-matchable (15% apart, unstable, other meter) → a filter blend over 2 of B's bars, B's drop on A's phrase.
for (const [b, why] of [[track({ bpm: 143 }), 'tempo'], [track({ stable: false }), 'unstable'], [track({ beatsPerBar: 3 }), 'meter']]) {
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
  near(p.dropAt - p.inFrom, 2 * bBar, 1e-9);
  near(p.swapAt, 2 * bBar, 1e-9);
  near(p.exitAt + p.swapAt, a.outroStart); // B's drop on A's phrase start
  near(p.inDelay, 0, 1e-9); // B's 2 bars are longer than A's one
  // A's dry signal stops on the drop (not a beat after it: that sounded late); its last bar goes into the reverb.
  near(p.length, p.swapAt + REVERB_CUT_SEC, 1e-9);
  near(p.reverbFrom, p.swapAt - bar(120), 1e-9);
}
// B opens at full (no intro): its swap moves to its first half-phrase and its opening comes in under A,
// beat-matched (a loud lead-in: 2 bars), never from its first bar as the drop.
{
  const a = track();
  const b = track({ introBars: 0, start: 0.5 });
  const p = planAutoMix(a, b);
  assert.equal(p.beatmatch, true);
  assert.equal(p.dropKind, 'pushed');
  near(p.dropAt, b.downbeats[4]);
  assert.equal(p.bars, 2);
  near(p.inFrom, b.downbeats[2]);
  near(p.exitAt + p.swapAt, a.outroStart);
  // Not beat-matchable: a filter blend over its 2 bars before the pushed swap.
  const f = planAutoMix(track({ bpm: 100 }), b);
  assert.equal(f.beatmatch, false);
  near(f.dropAt, b.downbeats[4]);
  near(f.inFrom + f.preroll, b.downbeats[2]);
}

// A's tail: steps down as B hits (TAIL_LEVEL), beat-matched; filter blends keep their dip.
{
  assert.equal(planAutoMix(track(), track()).tailLevel, TAIL_LEVEL);
  assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 143 })).tailLevel, FILTER_OUT_LEVEL);
}

// Bass swap: early / mid / drop, on A's downbeats inside the build; short builds, clashing keys and a high-passed B on the drop.
{
  const base = { bars: 4, key: 'same', fadeIn: 'eq', dropKind: 'body', quietOut: false };
  const all = new Set(Array.from({ length: 200 }, (_, seed) => pickBassSwap({ ...base, seed })));
  assert.deepEqual([...all].sort(), ['drop', 'early', 'mid']);
  const quiet = new Set(Array.from({ length: 200 }, (_, seed) => pickBassSwap({ ...base, quietOut: true, seed })));
  assert.deepEqual([...quiet].sort(), ['early', 'mid']);
  for (let seed = 0; seed < 100; seed++) {
    assert.equal(pickBassSwap({ ...base, bars: 2, seed }), 'drop');
    assert.equal(pickBassSwap({ ...base, key: 'clash', seed }), 'drop');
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
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 143 })).inLevel, FILTER_IN_LEVEL);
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
    for (const bm of [true, false]) {
      const fl = blendFilters(fadeIn, fadeOut, bm, 10, 8);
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
assert.equal(blendFilters('bass', 'eq', true, 10, 8).inBassCut, true);
assert.equal(blendFilters('highpass', 'eq', true, 10, 8).inBassCut, true); // its own high-pass pair, whatever the entry
assert.equal(blendFilters('bass', 'sweepLow', true, 10, 8).outBassCut, true); // a low-passed A kept its bass under B's
assert.equal(blendFilters('bass', 'eq', true, 10, 8).outBassCut, true);

// Stretch lead: none at 1, grows with the speed-up until the window edge, small when slowing down.
assert.equal(stretchLead(1, 15), 0);
near(stretchLead(1.001, 10), 0.01);
assert.equal(stretchLead(1.04, 15), STRETCH_EDGE_LAG_SEC);
near(stretchLead(0.95, 15), 0.002);

console.log('automix selfcheck: ok');
