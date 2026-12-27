// One listener must not fill the guest home. Run: node src/lib/home/guestHome.selfcheck.js
import assert from "node:assert/strict";
import { capPerArtist } from "./capPerArtist.js";
import { arrangeGuestMixes } from "./guestMixes.js";

const song = (_id, artist) => ({ _id, artist: [{ _id: artist }] });
assert.deepEqual(
  capPerArtist(
    [song(1, "a"), song(2, "a"), song(1, "a"), song(3, "a"), song(4, "b"), song(5, "c")],
    { max: 2, limit: 3 },
  ).map((s) => s._id),
  [1, 2, 4],
);

const day = 24 * 60 * 60 * 1000;
const mix = (type, sourceKey, age = 0) => ({
  type,
  sourceKey,
  lastGeneratedAt: new Date(Date.UTC(2026, 0, 30) - age * day),
});
const slugs = (list) => list.map((m) => m.sourceKey);
const options = {
  genreSlugs: ["hip-hop", "rock", "pop", "electronic", "jazz", "metal", "old"],
  moodSlugs: ["calm", "workout", "party", "focus", "night-drive"],
  limit: 12,
};
const full = arrangeGuestMixes(
  [
    ...options.genreSlugs.map((s) => mix("GENRE_MIX", s, s === "old" ? 11 : 0)),
    ...options.moodSlugs.map((s) => mix("MOOD_MIX", s)),
  ],
  options,
);
assert.deepEqual(slugs(full.moods), options.moodSlugs);
// "old" is no longer rebuilt.
assert.deepEqual(slugs(full.genres), options.genreSlugs.slice(0, -1));
assert.deepEqual(arrangeGuestMixes([], options), { moods: [], genres: [] });

console.log("guestHome selfcheck: ok");
