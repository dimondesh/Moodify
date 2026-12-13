/**
 * Self-check: a play event from the client becomes a valid document.
 * Run: node src/models/playEvent.selfcheck.js
 */
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { PlayEvent, buildPlayEvent } from "./playEvent.model.js";

const user = new mongoose.Types.ObjectId();
const song = { _id: new mongoose.Types.ObjectId(), duration: 180 };
const build = (body) => buildPlayEvent(user, song, body);

const event = build({
  listenedSec: 12.5,
  manual: true,
  context: { type: "playlist", entityId: "liked" },
});
assert.ok(!new PlayEvent(event).validateSync(), "virtual playlist id is fine");
assert.equal(event.durationSec, 180, "duration comes from the song");
assert.equal(event.skipped, true);
assert.equal(new PlayEvent(event).context.type, "playlist");

assert.equal(build({ listenedSec: 45, manual: true }).skipped, false);
assert.equal(build({ listenedSec: 5, manual: false }).skipped, false);
assert.equal(build({ listenedSec: 45, context: null }).context, undefined);
for (const bad of [undefined, {}, { listenedSec: 0 }, { listenedSec: "9" }, { listenedSec: NaN }]) {
  assert.equal(build(bad), null);
}

console.log("playEvent.selfcheck: ok");
