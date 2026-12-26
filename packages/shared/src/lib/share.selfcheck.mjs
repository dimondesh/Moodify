// Guards sharing to friends: it used to report success with no connection.
// Run: node packages/shared/src/lib/share.selfcheck.mjs  (Node >= 23, type stripping)
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The source imports without extensions, as the bundlers allow.
registerHooks({
  resolve: (specifier, context, next) =>
    next(
      specifier.startsWith(".") && !/\.\w+$/.test(specifier)
        ? `${specifier}.ts`
        : specifier,
      context,
    ),
});
const { configureStorage } = await import("../storage.ts");
const { filterFriends, sharePath, shareWithFriends, sortByRecentShares } =
  await import("./share.ts");

const saved = new Map();
configureStorage({
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
  removeItem: (key) => saved.delete(key),
});

const fakeSocket = (answer, connected = true) => {
  const sent = [];
  return {
    sent,
    connected,
    timeout: () => ({
      emitWithAck: async (_event, data) => {
        sent.push(data);
        return answer(data);
      },
    }),
  };
};
const friends = ["a", "b", "c"].map((id) => ({ _id: id, fullName: `Name ${id}` }));
const order = () => sortByRecentShares(friends, "me").map((f) => f._id).join("");
const share = (socket, friendIds, message = "") =>
  shareWithFriends(socket, { userId: "me", friendIds, type: "song", id: "s1", message });

// Offline: nothing is sent, nobody is reached or remembered.
const offline = fakeSocket(() => ({ ok: true }), false);
assert.deepEqual(await share(offline, ["b"]), ["b"]);
assert.equal(offline.sent.length, 0);
assert.equal(order(), "abc");

// One of two refused: only that one comes back, the card goes before the text.
const partly = fakeSocket((d) => (d.receiverId === "b" ? { error: "no" } : { ok: true }));
assert.deepEqual(await share(partly, ["b", "c"], " hi "), ["b"]);
assert.deepEqual(
  partly.sent.filter((d) => d.receiverId === "c").map((d) => [d.type, d.content]),
  [["share", "Shared a song"], ["text", "hi"]],
);
assert.equal(order(), "cab");

// A timeout is a failure.
const silent = fakeSocket(() => Promise.reject(new Error("timeout")));
assert.deepEqual(await share(silent, ["a"]), ["a"]);

assert.equal(sharePath("album", "x"), "/albums/x");
assert.deepEqual(filterFriends(friends, " NAME b ").map((f) => f._id), ["b"]);
console.log("share selfcheck: ok");
