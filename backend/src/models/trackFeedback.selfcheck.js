/**
 * "Not interested" / "hide from this mix": what is stored and what leaves a mix.
 * Run: node src/models/trackFeedback.selfcheck.js
 */
import assert from "node:assert/strict";
import mongoose from "mongoose";
import {
  TrackFeedback,
  buildFeedbackKey,
  isSystemPlaylist,
  withoutRejected,
} from "./trackFeedback.model.js";

const user = String(new mongoose.Types.ObjectId());
const song = String(new mongoose.Types.ObjectId());
const playlistId = String(new mongoose.Types.ObjectId());

const hide = buildFeedbackKey(user, song, { kind: "hide", playlistId });
assert.equal(hide.playlist, playlistId);
assert.ok(!new TrackFeedback(hide).validateSync());
assert.equal(buildFeedbackKey(user, song, { kind: "dislike", playlistId }).playlist, null);
assert.equal(buildFeedbackKey(user, song, { kind: "hide" }), null, "hide needs a mix");
assert.equal(buildFeedbackKey(user, song, { kind: "hide", playlistId: "liked" }), null);
assert.equal(buildFeedbackKey(user, song, { kind: "love", playlistId }), null);
assert.equal(buildFeedbackKey(user, "nope", { kind: "dislike" }), null);
assert.equal(buildFeedbackKey(user, song), null);

assert.ok(isSystemPlaylist({ type: "PERSONAL_MIX" }));
assert.ok(!isSystemPlaylist({ type: "USER_CREATED" }));
assert.ok(!isSystemPlaylist(null));

const songs = [{ _id: new mongoose.Types.ObjectId(song) }, { _id: new mongoose.Types.ObjectId() }];
assert.deepEqual(withoutRejected(songs, [{ song: new mongoose.Types.ObjectId(song) }]), [songs[1]]);
assert.equal(withoutRejected(songs, []), songs);

console.log("trackFeedback.selfcheck: ok");
