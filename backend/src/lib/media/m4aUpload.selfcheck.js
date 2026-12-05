/**
 * Guards the web-m4a spike (docs/web-m4a-spike.md): m4a upload stays OFF unless
 * AUDIO_M4A_UPLOAD=true (a deploy must not change the CDN), and the m4a path is
 * derived from the HLS id so the backfill overwrites instead of orphaning.
 * Run: cd backend && node src/lib/media/m4aUpload.selfcheck.js
 */
import assert from "node:assert/strict";

process.env.BUNNY_PULL_ZONE_HOSTNAME ||= "cdn.example.test";
const host = process.env.BUNNY_PULL_ZONE_HOSTNAME;
const { isM4aUploadEnabled, m4aRemotePathForHlsUrl } = await import(
  "./songUpload.service.js"
);

for (const v of [undefined, "", "false", "1", "yes"]) {
  if (v === undefined) delete process.env.AUDIO_M4A_UPLOAD;
  else process.env.AUDIO_M4A_UPLOAD = v;
  assert.equal(isM4aUploadEnabled(), false, `AUDIO_M4A_UPLOAD=${v}`);
}
for (const v of ["true", "TRUE"]) {
  process.env.AUDIO_M4A_UPLOAD = v;
  assert.equal(isM4aUploadEnabled(), true, `AUDIO_M4A_UPLOAD=${v}`);
}

assert.equal(
  m4aRemotePathForHlsUrl(`https://${host}/songs/hls/abc-123/master.m3u8`),
  "songs/audio/abc-123.m4a",
);
assert.equal(m4aRemotePathForHlsUrl("https://other.example/songs/hls/x/master.m3u8"), null);
assert.equal(m4aRemotePathForHlsUrl(`https://${host}/temp/x.mp3`), null);
assert.equal(m4aRemotePathForHlsUrl(null), null);

console.log("m4aUpload selfcheck OK");
