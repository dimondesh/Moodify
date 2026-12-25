// The Discord status follows the playback session: the real connectHub.js and
// discordPresenceEngine.js, with Discord replaced by a list of calls.
// Run: cd backend && node src/lib/activity/discordPresence.selfcheck.js
import assert from "node:assert/strict";
import { createConnectHub } from "../connect/connectHub.js";
import { buildActivity, createDiscordPresence } from "./discordPresenceEngine.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const song = (id, extra) => ({ id, title: `Song ${id}`, artists: "A, B", artistId: "a1", duration: 200, coverUrl: "https://cdn/x.webp", album: "Album", ...extra });

// --- The activity ---
{
  const a = buildActivity(song("1"), { position: 50, rate: 1.25, at: 1_000_000 }, "https://moodify.test/");
  assert.equal(a.type, 2);
  assert.deepEqual(a.timestamps, { start: 960_000, end: 1_120_000 });
  assert.equal(a.details_url, "https://moodify.test/track/1");
  assert.equal(a.assets.large_text, "Album");
  assert.equal(buildActivity(song("1", { title: "x".repeat(300) }), { position: 0, rate: 1, at: 0 }).details.length, 128);
  assert.ok(!("details_url" in buildActivity(song("1"), { position: 0, rate: 1, at: 0 }, "http://localhost:5173")));
}

// --- Following the player ---
const calls = [];
let hidden = false;
let failWith = [];
let nextSession = 1;
const discord = (call, result) => {
  calls.push(call);
  const status = failWith.shift();
  if (status) throw Object.assign(new Error(`HTTP ${status}`), { status, retryAfterMs: status === 429 ? 60 : undefined });
  return result;
};
const saved = [];
const presence = createDiscordPresence({
  describe: async (_userId, playback) =>
    hidden ? null : buildActivity(song(playback.songId), playback, "https://moodify.test"),
  put: async (_userId, session, activity) =>
    discord({ op: "put", session, title: activity.details }, session ?? `h${nextSession++}`),
  remove: async (_userId, session) => discord({ op: "remove", session }),
  saveSession: async (_userId, session) => void saved.push(session),
  settleMs: 10,
  minIntervalMs: 40,
  keepAliveMs: 400,
  errorDelayMs: 50,
});
const hub = createConnectHub({
  emit: () => {},
  graceMs: 20,
  onPlayback: (userId, state) =>
    presence.setPlayback(
      userId,
      state?.isPlaying
        ? { songId: state.currentSong._id, position: state.position, rate: state.rate, at: Date.now() }
        : null,
    ),
});
const take = async (ms = 100) => {
  await sleep(ms);
  return calls.splice(0);
};
const playing = (id, position = 0) => ({ currentSong: { _id: id }, isPlaying: true, position, rate: 1, duration: 200 });

await hub.register("u", "s1", { id: "d1" });
hub.claim("u", "s1", playing("1"));
assert.deepEqual(await take(), [], "not connected: nothing is sent");

presence.link("u");
assert.deepEqual(await take(), [{ op: "put", session: null, title: "Song 1" }], "connected mid-song");
assert.deepEqual(saved, ["h1"]);

hub.update("u", "s1", { masterVolume: 5, ...playing("1", 0.2) });
assert.deepEqual(await take(), [], "same song and position: no update");

hub.update("u", "s1", playing("1", 90));
assert.deepEqual(await take(), [{ op: "put", session: "h1", title: "Song 1" }], "seek");

for (const id of ["2", "3", "4"]) hub.update("u", "s1", playing(id));
assert.deepEqual(await take(), [{ op: "put", session: "h1", title: "Song 4" }], "quick skips send the last song");

hub.update("u", "s1", { isPlaying: false });
assert.deepEqual(await take(), [{ op: "remove", session: "h1" }], "pause");
assert.equal(saved.at(-1), null);

hub.update("u", "s1", playing("4"));
assert.deepEqual(await take(), [{ op: "put", session: null, title: "Song 4" }], "resume");

hidden = true;
presence.refresh("u");
assert.deepEqual(await take(), [{ op: "remove", session: "h2" }], "anonymous mode");
hidden = false;
presence.refresh("u");
assert.equal((await take()).length, 1);

failWith = [400];
hub.update("u", "s1", playing("5"));
assert.deepEqual(
  await take(150),
  [{ op: "put", session: "h3", title: "Song 5" }, { op: "put", session: null, title: "Song 5" }],
  "an expired session is replaced",
);

failWith = [429, 500];
hub.update("u", "s1", playing("6"));
assert.equal((await take(300)).length, 3, "retried after errors");

assert.equal((await take(450)).length, 1, "kept alive");

hub.disconnect("u", "s1");
assert.deepEqual(await take(), [{ op: "remove", session: "h4" }], "the device is gone");

await hub.register("u", "s2", { id: "d1" });
hub.claim("u", "s2", playing("7"));
await take();
assert.equal(await presence.unlink("u"), "h5");
hub.update("u", "s2", playing("8"));
assert.deepEqual(await take(), [], "disconnected: nothing is sent");

console.log("discordPresence selfcheck passed");
process.exit(0);
