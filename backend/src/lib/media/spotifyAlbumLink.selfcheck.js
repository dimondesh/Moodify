// Run: cd backend && node src/lib/media/spotifyAlbumLink.selfcheck.js
import assert from "node:assert/strict";
import { parseSpotifyAlbumId } from "./spotifyAlbumLink.js";

const ID = "4aawyAB9vmqN3uQ7FjRGTy";

for (const link of [
  `https://open.spotify.com/album/${ID}`,
  `  https://open.spotify.com/album/${ID}?si=abc \n`,
  `https://open.spotify.com/intl-ru/album/${ID}?si=abc`,
  `open.spotify.com/album/${ID}/`,
  `spotify:album:${ID}`,
]) {
  assert.equal(parseSpotifyAlbumId(link), ID, link);
}

for (const link of [
  undefined,
  { $ne: null },
  "",
  `https://open.spotify.com/track/${ID}`,
  `https://open.spotify.com/album/${ID}x`,
  `https://evil.com/?u=open.spotify.com/album/${ID}`,
  `https://open.spotify.com.evil.com/album/${ID}`,
]) {
  assert.equal(parseSpotifyAlbumId(link), null, String(link));
}

console.log("spotifyAlbumLink selfcheck OK");
