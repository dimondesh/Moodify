/**
 * Guards pairing Spotify and Deezer album tracks by position, used when a
 * title can't be recognized.
 *
 *   cd backend && node src/lib/integrations/albumPosition.selfcheck.js
 */
import assert from "assert/strict";
import { pairAlbumTracks } from "./deemixDownload.service.js";

const sp = [
  { name: "Артём (Skit)", duration_ms: 31000 },
  { name: "Быстро", duration_ms: 116000 },
];
const dz = [
  { title: "Completely Translated", duration: 30 },
  { title: "Bystro", duration: 116 },
];

assert.deepEqual(pairAlbumTracks(sp, dz)[0], ["Артём (Skit)", "Completely Translated"]);
assert.deepEqual(pairAlbumTracks(sp, [...dz].reverse()), [], "other order");
assert.deepEqual(pairAlbumTracks(sp, dz.slice(1)), [], "other track count");
console.log("albumPosition selfcheck OK");
