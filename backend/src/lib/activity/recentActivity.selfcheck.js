// Deleted playlists must not come back in "recently listened".
// Run from backend/: node src/lib/activity/recentActivity.selfcheck.js
import "dotenv/config";
import assert from "node:assert/strict";
import { Playlist } from "../../models/playlist.model.js";
import { withoutDeletedPlaylists } from "./recentActivity.service.js";

Playlist.find = () => ({
  select: () => ({ lean: async () => [{ _id: "alive" }] }),
});

const rows = [
  { entityType: "Playlist", entityId: "deleted" },
  { entityType: "Album", entityId: "deleted" },
  { entityType: "Playlist", entityId: "alive" },
];
assert.deepEqual(await withoutDeletedPlaylists(rows), rows.slice(1));
console.log("recentActivity selfcheck: ok");
process.exit(0);
