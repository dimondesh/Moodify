// node packages/shared/src/lib/friendsActivity.selfcheck.mjs
import assert from "node:assert/strict";
import {
  formatShortRelativeTime,
  getFriendStatus,
  getFriendsActivitySortTime,
  rememberActivity,
  shouldShowInFriendsActivity,
} from "./friendsActivity.ts";

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const song = { songId: "s", songTitle: "t", artists: [], albumId: "a" };
const friend = { _id: "f", lastActivity: song, lastActivityAt: ago(10) };
const stale = { _id: "o", lastActivity: song, lastActivityAt: ago(8 * 24 * 60) };

assert.equal(formatShortRelativeTime(ago(0)), "1m");
assert.equal(formatShortRelativeTime(ago(59)), "59m");
assert.equal(formatShortRelativeTime(ago(60)), "1h");
assert.equal(formatShortRelativeTime(ago(25 * 60)), "1d");
assert.equal(formatShortRelativeTime(ago(15 * 24 * 60)), "2w");
assert.equal(formatShortRelativeTime("nope"), null);

const status = (user, online, live) =>
  getFriendStatus(user, new Set(online ? [user._id] : []), new Map(live ? [[user._id, live]] : []));

// Playing now: no "ago".
assert.deepEqual(status(friend, true, song), { track: song, isLive: true, ago: null });
// Online but paused, and offline: the last track and when.
assert.deepEqual(status(friend, true, "Idle"), { track: song, isLive: false, ago: "10m" });
assert.deepEqual(status(friend, false), { track: song, isLive: false, ago: "10m" });
// Older than a week: kept while online, dropped offline.
assert.deepEqual(status(stale, true), { track: song, isLive: false, ago: "1w" });
assert.deepEqual(status(stale, false), { track: null, isLive: false, ago: null });
// Never listened: just online.
assert.deepEqual(status({ _id: "n" }, true, "Idle"), { track: null, isLive: false, ago: null });

// Pausing makes the live song the last listened one.
const [paused] = rememberActivity([{ _id: "n" }], "n", song, "Idle");
assert.deepEqual(status(paused, true, "Idle"), { track: song, isLive: false, ago: "1m" });
const unchanged = [{ _id: "n" }];
assert.equal(rememberActivity(unchanged, "n", "Idle", "Idle"), unchanged);

assert.equal(shouldShowInFriendsActivity(friend, "me", new Set()), true);
assert.equal(shouldShowInFriendsActivity(stale, "me", new Set()), false);
assert.equal(shouldShowInFriendsActivity(stale, "me", new Set(["o"])), true);
assert.equal(shouldShowInFriendsActivity(friend, "f", new Set(["f"])), false);
assert.ok(getFriendsActivitySortTime(stale, new Set(["o"])) > getFriendsActivitySortTime(friend, new Set()));

console.log("friendsActivity selfcheck ok");
