/**
 * Who may see a playlist and change its tracks. No database.
 *
 * Run from backend/: node src/lib/playlists/playlistAccess.selfcheck.js
 */
import assert from "node:assert/strict";
import mongoose from "mongoose";
import {
  canEditPlaylistTracks,
  canUserViewPlaylist,
  isPlaylistOwner,
} from "./playlistAccess.js";

const [owner, friend, stranger] = [1, 2, 3].map(() => new mongoose.Types.ObjectId());
const mine = { owner, collaborators: [friend], isPublic: false };
const populated = {
  owner: { _id: owner },
  collaborators: [{ _id: friend, fullName: "F" }],
  isPublic: false,
};

for (const playlist of [mine, populated]) {
  assert.equal(isPlaylistOwner(playlist, String(owner)), true);
  assert.equal(isPlaylistOwner(playlist, String(friend)), false);
  for (const [user, allowed] of [
    [String(owner), true],
    [String(friend), true],
    [String(stranger), false],
    [undefined, false],
  ]) {
    assert.equal(canEditPlaylistTracks(playlist, user), allowed);
    assert.equal(canUserViewPlaylist(playlist, user), allowed);
    assert.equal(canUserViewPlaylist({ ...playlist, isPublic: true }, user), true);
    // Public is for listening, not for editing.
    assert.equal(canEditPlaylistTracks({ ...playlist, isPublic: true }, user), allowed);
  }
}

// Generated playlists belong to nobody, not even the person they are made for.
const mix = { owner: null, madeFor: friend, isSystem: true, isPublic: false };
assert.equal(canUserViewPlaylist(mix, String(friend)), true);
assert.equal(canEditPlaylistTracks(mix, String(friend)), false);
assert.equal(canEditPlaylistTracks(mix, undefined), false);
assert.equal(canUserViewPlaylist(mix, String(stranger)), false);

// A radio: private to lists and search, but anyone with the link opens it. Nobody edits it.
const radio = { owner: null, madeFor: friend, isSystem: true, isPublic: false, type: "RADIO" };
assert.equal(canUserViewPlaylist(radio, null), true);
assert.equal(canEditPlaylistTracks(radio, friend), false);

console.log("playlistAccess.selfcheck: ok");
