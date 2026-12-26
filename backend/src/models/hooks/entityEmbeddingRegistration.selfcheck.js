/**
 * Repro for hooks that never fired: they were added to the schema after
 * `mongoose.model()` had compiled it, and the save hook asked isModified() in
 * post("save"), where it is already reset. No database: driver calls are stubbed.
 *
 * Run: node src/models/hooks/entityEmbeddingRegistration.selfcheck.js
 */
import mongoose from "mongoose";

process.env.BUNNY_PULL_ZONE_HOSTNAME ??= "cdn.invalid";
process.env.SKIP_EMBEDDING_HOOKS = "0";
const { Playlist } = await import("../playlist.model.js");

const id = new mongoose.Types.ObjectId();
let refreshed = false;

Playlist.collection.findOneAndUpdate = async () => ({ _id: id });
Playlist.collection.findOne = async () => ({ _id: id, tracks: [] });
Playlist.collection.updateOne = async (_filter, update) => {
  if (update.$set && "embedding" in update.$set) refreshed = true;
  return { matchedCount: 1 };
};

// The hooks are fire-and-forget and load the service lazily.
const expectRefresh = async (label, write) => {
  refreshed = false;
  await write();
  for (let i = 0; i < 100 && !refreshed; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!refreshed) {
    console.error(`FAIL: ${label} did not refresh the playlist embedding`);
    process.exit(1);
  }
};

await expectRefresh("findOneAndUpdate", () =>
  Playlist.findOneAndUpdate({ _id: id }, { $set: { tracks: [] } }),
);

await expectRefresh("save", () => {
  const playlist = Playlist.hydrate({ _id: id, title: "t", tracks: [] });
  playlist.tracks.push({ song: new mongoose.Types.ObjectId() });
  return playlist.save();
});

console.log("entityEmbeddingRegistration.selfcheck: ok");
process.exit(0);
