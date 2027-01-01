// Guards the AutoMix order of autoplay recommendations: the server's idea of
// "can be beat-matched" agrees with the app's planner, and the chain prefers
// transitions that mix, without losing or repeating songs.
// Run: cd backend && node src/lib/recommendations/mixOrder.selfcheck.js  (Node >= 23.5)
import assert from "node:assert/strict";
import { beatmatchGap, chainByMix, keyMatch, transitionScore } from "./mixOrder.js";
import {
  keyMatch as appKeyMatch,
  planAutoMix,
} from "../../../../packages/shared/src/player/automix.ts";

const track = ({ bpm = 124, camelot = "8A", stable = true, beatsPerBar = 4, jitter = 0 } = {}) => {
  const bar = (60 / bpm) * beatsPerBar;
  const downbeats = Array.from(
    { length: 97 },
    (_, i) => 0.5 + i * bar + (i % 2 ? jitter * bar : 0),
  );
  return {
    duration: downbeats[96] + 4,
    bpm,
    beatsPerBar,
    startBpm: bpm,
    startStable: stable,
    endBpm: bpm,
    endStable: stable,
    gridAgreement: 0.9,
    downbeats,
    phrases: downbeats.filter((_, i) => i % 8 === 0 && i < 96),
    introEnd: downbeats[16],
    outroStart: downbeats[80],
    contentStart: 0.5,
    contentEnd: downbeats[96],
    energy: downbeats.slice(1).map((_, i) => (i < 16 ? 0.45 : i >= 80 ? 0.3 : 0.85)),
    camelot,
  };
};

// Same verdict as the app.
const variants = [
  {}, { bpm: 126 }, { bpm: 140 }, { bpm: 170 }, { bpm: 62 }, { bpm: 90 },
  { beatsPerBar: 3 }, { stable: false }, { stable: false, jitter: 0.2 },
].map(track);
for (const a of variants) {
  for (const b of variants) {
    const plan = planAutoMix(a, b, 1);
    assert.equal(
      beatmatchGap(a, b) !== null,
      plan.beatmatch,
      `${a.bpm} → ${b.bpm}: ${plan.why ?? "matched"}`,
    );
  }
}
const keys = [null, "8A", "8B", "9A", "9B", "10A", "12B", "1B"];
for (const a of keys) for (const b of keys) assert.equal(keyMatch(a, b), appKeyMatch(a, b));

assert.ok(transitionScore(track(), track()) > transitionScore(track(), track({ camelot: "3A" })));
assert.ok(transitionScore(track(), track()) > transitionScore(track(), track({ bpm: 145 })));
assert.equal(transitionScore(track(), undefined), 0, "no analysis");

// The chain.
const song = (id, camelot = "8A", artist = id) => ({ _id: id, audioFeatures: { camelot }, artist: [{ _id: artist }] });
const ids = (list) => list.map((s) => s._id);
const mixes = new Map([
  ["from", track()],
  ["waltz", track({ beatsPerBar: 3 })],
  ["near", track({ bpm: 125 })],
  ["far", track({ bpm: 150 })],
]);
const list = [song("waltz"), song("far"), song("near"), song("none")];
assert.deepEqual(ids(chainByMix(song("from"), list, mixes, 2)), ["near", "far"]);
assert.deepEqual(ids(chainByMix(song("from"), list, mixes, 10)).sort(), ids(list).sort());
assert.deepEqual(ids(chainByMix(song("from"), list, new Map(), 10)), ids(list), "no analysis: similarity order");
// Equally good: not the same artist twice in a row.
const same = new Map(["from", "x", "y", "z"].map((id) => [id, track()]));
assert.deepEqual(
  ids(chainByMix(song("from", "8A", "A"), [song("x", "8A", "A"), song("y", "8A", "B"), song("z")], same, 2)),
  ["y", "x"],
);

console.log("mixOrder selfcheck ok");
