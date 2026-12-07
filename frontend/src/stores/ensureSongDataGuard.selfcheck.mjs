/**
 * Locks the ensureSongData guard: list/persist payloads have audioUrl but omit
 * lyrics. Also: playback is m4a only, so a persisted pre-m4a song that carries
 * just hlsUrl must count as incomplete (refetched), and neither the store nor
 * the player may depend on hlsUrl / hls.js again.
 * Run: node frontend/src/stores/ensureSongDataGuard.selfcheck.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// The store logic moved to packages/shared (phase 2 of the mobile app); the
// web usePlayerStore.ts only wires the platform in.
const src = readFileSync(
  join(here, "..", "..", "..", "packages", "shared", "src", "player", "playerStore.ts"),
  "utf8",
);
const webStore = readFileSync(join(here, "usePlayerStore.ts"), "utf8");
const player = readFileSync(join(here, "..", "layout", "AudioPlayer.tsx"), "utf8");

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

const good =
  /if \(song\.audioUrl && song\.lyrics !== undefined\) return song;/.test(src);
const bad = /if \(song\.audioUrl\) return song;/.test(src);
if (!good || bad) {
  fail("ensureSongData must skip fetch only when audioUrl AND lyrics are present");
}
if (/hlsUrl|instrumentalUrl\b/.test(src + webStore)) {
  fail("usePlayerStore must not use hlsUrl / instrumentalUrl (m4a only)");
}
if (/hls\.js|hlsUrl|instrumentalUrl\b/.test(player)) {
  fail("AudioPlayer must not use hls.js / hlsUrl / instrumentalUrl (m4a only)");
}

/** Same completeness rule as ensureSongData early-return. */
const isComplete = (song) =>
  Boolean(song.audioUrl) && song.lyrics !== undefined;

const cases = [
  [{ audioUrl: "x" }, false],
  [{ audioUrl: "x", lyrics: "" }, true],
  [{ audioUrl: "x", lyrics: "[00:01]a" }, true],
  [{ hlsUrl: "x", lyrics: "" }, false],
  [{}, false],
];
for (const [song, want] of cases) {
  if (isComplete(song) !== want) fail(`completeness mismatch ${JSON.stringify(song)} ${want}`);
}
console.log("ok");
