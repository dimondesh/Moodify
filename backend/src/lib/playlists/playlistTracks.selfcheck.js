/**
 * Playlist.tracks holds objects, the API still answers with a flat `songs`.
 * No database.
 *
 * Run from backend/: node src/lib/playlists/playlistTracks.selfcheck.js
 */
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { toTracks, trackSongIds, withFlatSongs } from "./playlistTracks.js";

const id = () => new mongoose.Types.ObjectId();
const ids = [id(), id(), id()];

assert.deepEqual(trackSongIds({ tracks: toTracks(ids) }), ids);
assert.deepEqual(trackSongIds({}), []);
assert.deepEqual(trackSongIds(null), []);
assert.deepEqual(toTracks([ids[0]]), [
  { song: ids[0], addedBy: null, addedAt: null },
]);

// A song deleted from the catalogue populates as null: the others keep their own author.
const [ann, bob] = [{ _id: id(), fullName: "Ann" }, { _id: id(), fullName: "Bob" }];
const addedAt = new Date();
const flat = withFlatSongs({
  title: "t",
  tracks: [
    { song: { _id: ids[0], title: "a" }, addedBy: ann, addedAt },
    { song: null, addedBy: ann, addedAt },
    { song: { _id: ids[2], title: "c" }, addedBy: bob, addedAt: null },
  ],
});
assert.equal("tracks" in flat, false);
assert.deepEqual(flat.songs, [
  { _id: ids[0], title: "a", addedBy: ann, addedAt },
  { _id: ids[2], title: "c", addedBy: bob, addedAt: null },
]);

// Not populated: ids, as before.
assert.deepEqual(withFlatSongs({ tracks: toTracks(ids) }).songs, ids);
assert.deepEqual(withFlatSongs({ title: "t" }).songs, []);
assert.equal(withFlatSongs(null), null);

// An edit saved late must not write an empty list over songs or people added meanwhile.
process.env.BUNNY_PULL_ZONE_HOSTNAME ??= "cdn.test";
const { Playlist } = await import("../../models/playlist.model.js");
const old = Playlist.hydrate({ _id: new mongoose.Types.ObjectId(), title: "a" });
assert.equal(old.toObject().tracks, undefined);
assert.equal(old.toObject().collaborators, undefined);

console.log("playlistTracks.selfcheck: ok");
