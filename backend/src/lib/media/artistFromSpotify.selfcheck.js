/**
 * Two albums of one new artist requested at the same moment must create the
 * artist once, and a failed attempt must not block the next one.
 *
 * Run: cd backend && node src/lib/media/artistFromSpotify.selfcheck.js
 */
import assert from "node:assert/strict";
import { Artist } from "../../models/artist.model.js";

process.env.BUNNY_PULL_ZONE_HOSTNAME ||= "cdn.test";
const { findOrCreateArtistFromSpotify } = await import(
  "./artistFromSpotify.service.js"
);

const saved = [];
const tick = () => new Promise((r) => setTimeout(r, 5));
Artist.findOne = async ({ name }) => {
  await tick();
  return saved.find((a) => a.name === name) ?? null;
};
const create = async ({ name }) => {
  await tick();
  const artist = { name };
  saved.push(artist);
  return artist;
};

const artist = { id: "1", name: "New" };
const [a, b] = await Promise.all([
  findOrCreateArtistFromSpotify(artist, create),
  findOrCreateArtistFromSpotify(artist, create),
]);
assert.equal(a, b);
assert.equal(await findOrCreateArtistFromSpotify(artist, create), a);
assert.equal(saved.length, 1);

const other = { id: "2", name: "Other" };
await assert.rejects(
  findOrCreateArtistFromSpotify(other, async () => {
    throw new Error("429");
  }),
);
assert.equal((await findOrCreateArtistFromSpotify(other, create)).name, "Other");

console.log("artistFromSpotify.selfcheck: ok");
process.exit(0);
