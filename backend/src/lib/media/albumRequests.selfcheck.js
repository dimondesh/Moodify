// Album request limits against mass adding: per user, per IP, the whole queue.
// Needs a local Redis; Mongo is stubbed and nothing reaches Spotify.
// Run: cd backend && node src/lib/media/albumRequests.selfcheck.js
import assert from "node:assert/strict";
import redisClient, { connectRedis } from "../core/redis.js";
import { Album } from "../../models/album.model.js";
import { AlbumRequest } from "../../models/albumRequest.model.js";
import { AppSetting } from "../../models/appSetting.model.js";
import { createAlbumRequest } from "./albumRequests.service.js";

await connectRedis();
redisClient.hGetAll = async () => ({}); // Deezer and Gemini work

let processing = 1;
let today = 1;
let queued = 0;
AppSetting.findById = () => ({ lean: async () => null });
AlbumRequest.find = () => ({ lean: async () => [] });
AlbumRequest.exists = async () => null;
AlbumRequest.create = async () => ({ _id: "r" });
AlbumRequest.deleteOne = async () => {};
AlbumRequest.countDocuments = async (q) => (q.status === "processing" ? processing : today);
Album.countDocuments = () => ({ setOptions: async () => queued });

const stamp = Date.now();
const ip = `selfcheck-${stamp}`;
const key = `ratelimit:album-request-ip:${ip}`;
let n = 0;
const refused = async (code) => {
  const user = { id: `selfcheck-${stamp}-${n++}`, isAdmin: false };
  await assert.rejects(
    createAlbumRequest(user, "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy", ip),
    { code },
  );
  await redisClient.del(`ratelimit:album-request:${user.id}`);
};

processing = 4;
await refused("tooManyProcessing");
processing = 1;
today = 11;
await refused("dailyLimit");
today = 1;
queued = 30;
await refused("busy");
queued = 0;
assert.equal(await redisClient.zCard(key), 0, "a refused request counts for the IP");

await redisClient.zAdd(
  key,
  Array.from({ length: 15 }, (_, i) => ({ score: Date.now(), value: String(i) })),
);
await refused("dailyLimit");
assert.equal(await redisClient.zCard(key), 15);

await redisClient.del(key);
console.log("albumRequests selfcheck OK");
process.exit(0);
