/**
 * Guards the m4a-only upload: processAndUploadSong encodes one .m4a and uploads
 * nothing else (no HLS), new tracks land under songs/audio/<id>.m4a, and the
 * HLS helpers stay gone from the media services.
 * Run: cd backend && node src/lib/media/m4aUpload.selfcheck.js
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.BUNNY_PULL_ZONE_HOSTNAME ||= "cdn.example.test";
const { audioRemotePathForId } = await import("./songUpload.service.js");

assert.equal(audioRemotePathForId("abc-123"), "songs/audio/abc-123.m4a");

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFile(path.join(here, f), "utf8");
const upload = await read("songUpload.service.js");
const ffmpegSrc = await read("ffmpeg.service.js");

assert.ok(upload.includes("encodeToM4a"), "processAndUploadSong must encode m4a");
for (const [name, src] of [
  ["songUpload.service.js", upload],
  ["ffmpeg.service.js", ffmpegSrc],
]) {
  for (const banned of [/hls/i, /m3u8/, /AUDIO_M4A_UPLOAD/, /ffprobe/]) {
    assert.ok(!banned.test(src.replace(/temp_hls/g, "")), `${name} must not match ${banned}`);
  }
}

console.log("m4aUpload selfcheck OK");
