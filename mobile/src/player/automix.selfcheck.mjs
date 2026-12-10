// Guards the AutoMix plan (mobile phase 7b), "mix into the drop": the drop
// lands on the phrase where A's outro starts and on B's drop (first energy
// jump in its opening, else its body); B's bars before the drop run under A
// (4 bars, 2 on clashing keys, 8 over a quiet lead-in), A leaves over one bar
// after the drop through a rising high-pass (half a bar when the tempos
// differ: B takes its own tempo on the drop, A is never stretched); styles (bass swap / high-pass /
// low-pass) rotate by pair, clashing keys only the filters; B plays the build
// stretched to A's tempo (half/double tempo too); unstable or distant (> 10%) tempos,
// other meters or no room before the drop get a filter blend over up to 2 of
// B's bars; only missing data refuses (→ crossfade).
// Run from the repo root: node mobile/src/player/automix.selfcheck.mjs  (Node >= 23.5)
import assert from 'node:assert/strict';

const { planAutoMix, keyMatch, barsForKey, blendCurves, blendFilters, dropIndex, pairSeed, pickFades, stretchLead, STRETCH_EDGE_LAG_SEC, PRE_LEVEL, FILTER_IN_LEVEL, FILTER_OUT_LEVEL, CLASH_IN_LEVEL } =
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
assert.equal(barsForKey('same'), 4);
assert.equal(barsForKey('clash'), 2);
assert.equal(barsForKey('unknown'), 4);

// Drop: the energy jump at the end of the intro; without energy, introEnd.
{
  const b = track({ introBars: 16 });
  assert.equal(dropIndex(b), 16);
  assert.equal(dropIndex({ ...b, energy: undefined, introEnd: b.downbeats[8] }), 8);
  // A jump on a half phrase counts too.
  assert.equal(dropIndex(track({ introBars: 4 })), 4);
  // No intro, no jump: the body = the first downbeat.
  assert.equal(dropIndex(track({ introBars: 0 })), 0);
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
  assert.equal(p.fadeIn, 'eq');
  assert.equal(p.echoBeat, 0);
  near(p.length, 6 * bar(124), 1e-9); // + 2 bars of A's tail
  near(p.endAt, a.outroStart + 2 * bar(124), 1e-9);
  assert.equal(p.key, 'same');
}
// A already quiet over the build → a long plain fade.
{
  const a = { ...track(), energy: track().energy.map((e, i) => (i >= 70 ? 0.2 : e)) };
  assert.equal(planAutoMix(a, track()).fadeOut, 'fade');
}

// Fades for the situation: in step → eq / sweepHigh / sweepLow by pair (no sweepHigh on clashing keys),
// B complementing A's band; tempos apart or not beat-matched → echo; quiet A → fade.
{
  const base = { beatmatch: true, inStep: true, key: 'same', quietOut: false };
  const outs = new Set([0, 1, 2].map((seed) => pickFades({ ...base, seed }).fadeOut));
  assert.deepEqual([...outs].sort(), ['eq', 'sweepHigh', 'sweepLow']);
  const clash = new Set([0, 1, 2, 3].map((seed) => pickFades({ ...base, key: 'clash', seed }).fadeOut));
  assert.deepEqual([...clash].sort(), ['eq', 'sweepLow']);
  assert.equal(pickFades({ ...base, fadeOut: 0, seed: 1 }).fadeIn, 'lowpass'); // A thins out → B from under water
  assert.equal(pickFades({ ...base, seed: 2 }).fadeIn, 'highpass'); // A muffled → B thin
  assert.equal(pickFades({ ...base, seed: 0 }).fadeIn, 'eq');
  assert.equal(pickFades({ ...base, inStep: false, seed: 0 }).fadeOut, 'echo');
  assert.equal(pickFades({ ...base, quietOut: true, seed: 0 }).fadeOut, 'fade');
  assert.deepEqual(pickFades({ ...base, beatmatch: false, inStep: false, seed: 5 }), { fadeOut: 'echo', fadeIn: 'highpass' });
  assert.equal(pickFades({ ...base, inStep: false, key: 'clash', seed: 0 }).fadeIn, 'highpass');
  assert.equal(pairSeed('a1', 'b2'), pairSeed('a1', 'b2'));
  assert.notEqual(pairSeed('a1', 'b2'), pairSeed('b2', 'a1'));
}

// Quiet lead-in on B (and compatible keys) → 8 bars; clashing keys → 2.
assert.equal(planAutoMix(track(), track({ introLevel: 0.1 })).bars, 8);
assert.equal(planAutoMix(track(), track({ introLevel: 0.1, camelot: '3B' })).bars, 2);
assert.equal(planAutoMix(track(), track({ camelot: '3B' })).bars, 2);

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
  assert.notEqual(p.fadeOut, 'echo');
  near(p.length - p.swapAt, 2 * bar(128), 1e-9);
  assert.equal(p.echoBeat, 0);
}
// 9% apart still beat-matches; 11% doesn't.
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 131 })).beatmatch, true);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 133 })).beatmatch, false);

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
  assert.equal(p.fadeOut, 'echo');
  assert.equal(p.fadeIn, 'highpass');
  assert.equal(p.why, why);
  assert.equal(p.rate, 1);
  assert.equal(p.outRate, 1);
  near(p.dropAt, b.downbeats[16]);
  const bBar = b.downbeats[17] - b.downbeats[16];
  near(p.dropAt - p.inFrom, 2 * bBar, 1e-9);
  near(p.swapAt, 2 * bBar, 1e-9);
  near(p.exitAt + p.swapAt, a.outroStart); // B's drop on A's phrase start
  near(p.inDelay, 0, 1e-9); // B's 2 bars are longer than A's one
  near(p.length, p.swapAt + bar(120) / 4, 1e-9); // one dry beat of A, then its echo
  near(p.echoBeat, bBar / b.beatsPerBar, 1e-9);
}
// B starts on its body (no lead-in): A filters out alone over a bar, B starts on A's phrase.
{
  const a = track();
  const b = track({ introBars: 0, start: 0.5 });
  const p = planAutoMix(a, b);
  assert.equal(p.beatmatch, false);
  assert.equal(p.why, 'noRoom');
  near(p.swapAt, bar(124), 1e-9);
  near(p.inDelay, bar(124), 1e-9);
  near(p.inFrom, b.downbeats[0]);
  near(p.exitAt + p.swapAt, a.outroStart);
}
// Beat-matched blends start B with A.
assert.equal(planAutoMix(track(), track()).inDelay, 0);
// B's level under A: PRE_LEVEL / FILTER_IN_LEVEL, lower on clashing keys (two keys at once sound like a pitch jump).
assert.equal(planAutoMix(track(), track()).inLevel, PRE_LEVEL);
assert.equal(planAutoMix(track(), track({ camelot: '3B' })).inLevel, CLASH_IN_LEVEL);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 143 })).inLevel, FILTER_IN_LEVEL);
assert.equal(planAutoMix(track({ bpm: 120 }), track({ bpm: 143, camelot: '3B' })).inLevel, CLASH_IN_LEVEL);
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

// EQ / filter lanes: times inside the blend and ascending; frequencies positive; B ends flat after the drop;
// A ends thinned, muffled or with its highs down (no full-range tail).
for (const fadeOut of ['eq', 'sweepHigh', 'sweepLow', 'fade', 'echo']) {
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
assert.equal(blendFilters('highpass', 'eq', true, 10, 8).inBassCut, false);
assert.equal(blendFilters('bass', 'sweepLow', true, 10, 8).outBassCut, false);
assert.equal(blendFilters('bass', 'eq', true, 10, 8).outBassCut, true);

// Stretch lead: none at 1, grows with the speed-up until the window edge, small when slowing down.
assert.equal(stretchLead(1, 15), 0);
near(stretchLead(1.001, 10), 0.01);
assert.equal(stretchLead(1.04, 15), STRETCH_EDGE_LAG_SEC);
near(stretchLead(0.95, 15), 0.002);

console.log('automix selfcheck: ok');
