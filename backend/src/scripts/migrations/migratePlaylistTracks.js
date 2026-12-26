/**
 * Playlist.songs (ids) → Playlist.tracks ({ song, addedBy, addedAt }), and the indexes for
 * shared playlists. `songs` stays as it is: the previous release still reads it.
 *
 * npm run migrate:playlist-tracks                               counts only, writes nothing
 * npm run migrate:playlist-tracks -- --apply                    rebuilds tracks of every playlist that has `songs`
 * npm run migrate:playlist-tracks -- --apply --missing-only     only playlists with no tracks yet
 *
 * Run --apply before deploying this release and --missing-only after it: without the
 * flag, changes made by the new release would be overwritten.
 */
import "dotenv/config";
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");
const missingOnly = process.argv.includes("--missing-only");

await mongoose.connect(process.env.MONGO_URI, {
  autoIndex: false,
  autoCreate: false,
});
const playlists = mongoose.connection.db.collection("playlists");

// Playlists made by the new release have no `songs`. Shared ones that have tracks are in use.
const filter = {
  songs: { $type: "array" },
  ...(missingOnly
    ? { tracks: { $exists: false } }
    : {
        $or: [
          { tracks: { $exists: false } },
          { "collaborators.0": { $exists: false } },
        ],
      }),
};
// {$type: "array"} on a field looks at the field itself, so empty lists count too.
const toMigrate = await playlists.countDocuments(filter);
const [sum] = await playlists
  .aggregate([
    { $match: filter },
    { $group: { _id: null, songs: { $sum: { $size: "$songs" } } } },
  ])
  .toArray();
console.log(
  `${await playlists.countDocuments()} playlists, ${toMigrate} to migrate with ${sum?.songs ?? 0} songs`,
);

if (apply) {
  const { modifiedCount } = await playlists.updateMany(filter, [
    {
      $set: {
        tracks: {
          $map: {
            input: "$songs",
            as: "song",
            in: { song: "$$song", addedBy: null, addedAt: null },
          },
        },
      },
    },
  ]);
  await playlists.createIndex({ collaborators: 1 });
  await playlists.createIndex(
    { "collabInvite.code": 1 },
    {
      unique: true,
      partialFilterExpression: { "collabInvite.code": { $exists: true } },
    },
  );
  const different = await playlists.countDocuments({
    ...filter,
    $expr: { $ne: ["$songs", { $ifNull: ["$tracks.song", []] }] },
  });
  console.log(`Written ${modifiedCount}. Lists that differ from songs: ${different}`);
} else {
  const example = await playlists.findOne(
    { ...filter, "songs.0": { $exists: true } },
    { projection: { type: 1, songs: { $slice: 1 } } },
  );
  if (example) {
    console.log("Example:", JSON.stringify(example.songs), "→", JSON.stringify([
      { song: example.songs[0], addedBy: null, addedAt: null },
    ]));
  }
  console.log("Dry run, nothing written. Add --apply to write.");
}
// After the deploy these are the new release's own edits, or edits the old one made after
// --apply: check them before `songs` is dropped.
const drifted = await playlists
  .aggregate([
    {
      $match: {
        songs: { $type: "array" },
        type: "USER_CREATED",
        $expr: { $ne: ["$songs", { $ifNull: ["$tracks.song", []] }] },
      },
    },
    {
      $project: {
        songs: { $size: "$songs" },
        tracks: { $size: { $ifNull: ["$tracks", []] } },
        onlyInSongs: {
          $size: { $setDifference: ["$songs", { $ifNull: ["$tracks.song", []] }] },
        },
      },
    },
  ])
  .toArray();
console.log(`User playlists where tracks and songs differ: ${drifted.length}`);
drifted.forEach((p) =>
  console.log(`  ${p._id}: songs ${p.songs}, tracks ${p.tracks}, only in songs ${p.onlyInSongs}`),
);
await mongoose.disconnect();
