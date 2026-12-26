import crypto from "crypto";
import { FollowedUser } from "../../models/followedUser.model.js";
import { Song } from "../../models/song.model.js";
import "../../models/artist.model.js";
import redisClient from "../core/redis.js";
import { prepareCommand } from "./jamCommands.js";
import { createJamHub } from "./jamHub.js";

/** Redis hash: code -> the saved Jam. */
const KEY = "jams";
const CODE_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 10;

let hub = null;
let ready = null;

/** For connectHub: the host's player goes to the guests and stays active. */
export const jamConnectHooks = {
  onState: (userId, patch, full) => hub?.onState(userId, patch, full),
  keepActive: (userId) => hub?.isMember(userId) ?? false,
};

const newCode = () =>
  Array.from({ length: CODE_LENGTH }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join("");

const loadSongs = async (ids) => {
  const songs = await Song.find({ _id: { $in: ids } })
    .select(
      "title artist albumId trackNumber discNumber explicit images coverAccentHex audioUrl instrumentalAudioUrl duration",
    )
    .populate("artist", "name")
    .lean();
  // Plain ids, as over the API.
  const byId = new Map(
    JSON.parse(JSON.stringify(songs)).map((song) => [song._id, song]),
  );
  return ids.map((id) => byId.get(id)).filter(Boolean);
};

const areFriends = async (a, b) => {
  const [there, back] = await Promise.all([
    FollowedUser.exists({ follower: a, following: b }),
    FollowedUser.exists({ follower: b, following: a }),
  ]);
  return Boolean(there && back);
};

/** Wait for Redis: sockets are up before it is. */
const loadSaved = async () => {
  for (let i = 0; i < 50 && !redisClient.isReady; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!redisClient.isReady) return;
  const saved = await redisClient.hGetAll(KEY);
  hub.load(Object.values(saved).map((raw) => JSON.parse(raw)));
};

/** Listening together; see jamHub.js. */
export const initializeJam = (io, connect) => {
  hub = createJamHub({
    emit: (socketId, event, payload) => io.to(socketId).emit(event, payload),
    connect,
    newCode,
    save: async (jam) => {
      if (redisClient.isReady) await redisClient.hSet(KEY, jam.code, JSON.stringify(jam));
    },
    remove: async (code) => {
      if (redisClient.isReady) await redisClient.hDel(KEY, code);
    },
  });
  ready = loadSaved().catch((error) =>
    console.error("[Jam] Could not load the sessions:", error.message),
  );
};

export const registerJamHandlers = (socket) => {
  const { userId, id } = socket;
  const { profile } = socket.data;

  /** Answers with the handler's result; an error is an answer too. */
  const on = (event, handler) =>
    socket.on(event, async (...args) => {
      const ack = typeof args.at(-1) === "function" ? args.pop() : () => {};
      try {
        ack((await handler(args[0] ?? {})) ?? { ok: true });
      } catch (error) {
        console.error(`[Jam] ${event} failed:`, error);
        ack({ ok: false });
      }
    });

  on("jam:time", () => Date.now());
  on("jam:register", async ({ deviceId }) => {
    await ready;
    if (!socket.connected || typeof deviceId !== "string" || !deviceId) return { ok: false };
    return hub.register(userId, id, deviceId.slice(0, 64));
  });
  on("jam:create", () => hub.create(profile));
  on("jam:preview", async ({ code }) => {
    await ready;
    return hub.preview(code);
  });
  on("jam:join", (data) => hub.join(profile, id, data));
  on("jam:leave", () => hub.leave(userId));
  on("jam:kick", ({ userId: targetId }) => hub.kick(userId, targetId));
  on("jam:guests-control", ({ allowed }) => hub.setGuestsControl(userId, allowed));
  on("jam:invite", async ({ userId: targetId }) => {
    if (typeof targetId !== "string" || !(await areFriends(userId, targetId))) {
      return { ok: false, reason: "notFriends" };
    }
    return hub.invite(userId, targetId);
  });
  on("jam:follow", () => hub.follow(userId, id) ?? { ok: false });
  on("jam:command", async ({ action, args }) => {
    const reason = hub.refuse(userId, action);
    if (reason) return { ok: false, reason };
    const { name } = profile;
    const checked = await prepareCommand(action, args, { id: userId, name }, loadSongs);
    return checked ? hub.command(userId, { action, args: checked }) : { ok: false };
  });
  socket.on("jam:anchor", (anchor) => hub.anchor(userId, anchor ?? {}));
  socket.on("disconnect", () => hub.disconnect(userId, id));
};
