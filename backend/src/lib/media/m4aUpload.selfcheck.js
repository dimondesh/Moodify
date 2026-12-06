/**
 * Guards the m4a-only upload: processAndUploadSong encodes one .m4a and uploads
 * nothing else (no HLS dir, no hlsUrl in the result), new tracks land under
 * songs/audio/<id>.m4a, and the legacy HLS→m4a path mapping used by the
 * backfill / HLS-removal scripts stays the same.
 * Run: cd backend && node src/lib/media/m4aUpload.selfcheck.js
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.BUNNY_PULL_ZONE_HOSTNAME ||= "cdn.example.test";
const host = process.env.BUNNY_PULL_ZONE_HOSTNAME;
const { m4aRemotePathForHlsUrl, audioRemotePathForId } = await import(
  "./songUpload.service.js"
);

assert.equal(audioRemotePathForId("abc-123"), "songs/audio/abc-123.m4a");
assert.equal(
  m4aRemotePathForHlsUrl(`https://${host}/songs/hls/abc-123/master.m3u8`),
  "songs/audio/abc-123.m4a",
);
assert.equal(m4aRemotePathForHlsUrl("https://other.example/songs/hls/x/master.m3u8"), null);
assert.equal(m4aRemotePathForHlsUrl(`https://${host}/temp/x.mp3`), null);
assert.equal(m4aRemotePathForHlsUrl(null), null);

const here = path.dirname(fileURLToPath(import.meta.url));
const src = await fs.readFile(path.join(here, "songUpload.service.js"), "utf8");
const upload = src.slice(
  src.indexOf("export const processAndUploadSong"),
  src.indexOf("/** Delete an HLS rendition"),
);
assert.ok(upload.length > 0, "processAndUploadSong not found");
for (const banned of [
  "transcodeToHls",
  "segmentM4aToHls",
  "uploadDirectoryToBunny",
  "hlsUrl",
  "AUDIO_M4A_UPLOAD",
]) {
  assert.ok(!upload.includes(banned), `processAndUploadSong must not use ${banned}`);
}
assert.ok(upload.includes("encodeToM4a"), "processAndUploadSong must encode m4a");

console.log("m4aUpload selfcheck OK");
