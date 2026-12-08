/**
 * A listen counts after 30 s actually played; seeking to the end does not.
 * Run: node packages/shared/src/lib/listenTracker.selfcheck.mjs
 */
import assert from "node:assert/strict";
import { createListenTracker } from "./listenTracker.ts";

function player({ duration = 200, rate = 1 } = {}) {
  let time = 0;
  const tracker = createListenTracker(() => time);
  const state = {
    songId: "a",
    position: 0,
    duration,
    isPlaying: true,
    seekVersion: 0,
    canRecord: true,
  };
  const feed = () => (tracker.update({ ...state }) ? 1 : 0);
  feed();
  return {
    tracker,
    state,
    /** Plays for `seconds` of wall clock in 500 ms ticks; returns listens. */
    play(seconds) {
      let count = 0;
      for (let i = 0; i < seconds * 2; i++) {
        time += 500;
        state.position += 0.5 * rate;
        count += feed();
      }
      return count;
    },
    seek(position) {
      state.position = position;
      state.seekVersion += 1;
      return feed();
    },
    jump(position) {
      time += 500;
      state.position = position;
      return feed();
    },
    wait(seconds) {
      time += seconds * 1000;
      return feed();
    },
  };
}

let p = player();
assert.equal(p.play(29.5), 0);
assert.equal(p.play(0.5), 1);
assert.equal(p.play(100), 0, "once per playthrough");

p = player();
assert.equal(p.seek(190), 0);
assert.equal(p.play(10), 0, "seeking to the end is not a listen");

p = player();
p.play(40);
p.seek(10);
assert.equal(p.play(60), 0, "seeking back does not count twice");
p.seek(0);
assert.equal(p.play(30), 1, "a replay from the start counts again");

p = player();
p.play(40);
assert.equal(p.jump(0), 0);
assert.equal(p.play(30), 1, "repeat one (no seek) counts again");

p = player();
p.play(15);
p.seek(100);
assert.equal(p.play(15), 1, "played parts add up");

p = player();
p.play(20);
p.state.isPlaying = false;
p.wait(60);
p.state.isPlaying = true;
assert.equal(p.wait(60), 0, "pause and a stalled position add nothing");
assert.equal(p.play(10), 1);

p = player();
assert.equal(p.jump(150), 0, "an unannounced jump is not playback");
assert.equal(p.play(29), 0);

p = player();
p.state.position = 60;
assert.equal(p.wait(60), 1, "sparse background updates are not lost");

assert.equal(player({ rate: 2 }).play(15), 1, "30 s of the song, 15 s of clock");
assert.equal(player({ duration: 40 }).play(20), 1, "short track: half");

p = player();
p.state.canRecord = false;
assert.equal(p.play(45), 0);
p.state.canRecord = true;
assert.equal(p.play(0.5), 1, "records once allowed");
p.tracker.failed("a");
assert.equal(p.play(0.5), 1, "a failed request is retried");

p = player();
p.play(20);
p.state.songId = "b";
p.state.position = 0;
p.wait(0);
assert.equal(p.play(29), 0, "a new song starts from zero");

console.log("listenTracker ok");
