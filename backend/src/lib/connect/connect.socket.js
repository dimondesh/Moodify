import redisClient from "../core/redis.js";
import { setDiscordPlayback } from "../activity/discordPresence.service.js";
import { createConnectHub } from "./connectHub.js";

const SESSION_TTL_SEC = 30 * 24 * 60 * 60;
const key = (userId) => `connect:session:${userId}`;

let hub = null;

/** Playback sessions across a user's devices; see connectHub.js. */
export const initializeConnect = (io, { onState, keepActive } = {}) => {
  hub = createConnectHub({
    emit: (socketId, event, payload) => io.to(socketId).emit(event, payload),
    onPlayback: setDiscordPlayback,
    onState,
    keepActive,
    load: async (userId) => {
      const raw = redisClient.isReady ? await redisClient.get(key(userId)) : null;
      return raw ? JSON.parse(raw) : null;
    },
    save: async (userId, state) => {
      if (!redisClient.isReady) return;
      await redisClient.set(key(userId), JSON.stringify(state), {
        EX: SESSION_TTL_SEC,
      });
    },
  });
  return hub;
};

export const registerConnectHandlers = (socket) => {
  const { userId, id } = socket;
  const reply = (ack, value) => {
    if (typeof ack === "function") ack(value);
  };

  socket.on("connect:register", async (device, ack) => {
    reply(ack, await hub.register(userId, id, device, () => socket.connected));
  });
  socket.on("connect:can-play", (canPlay) =>
    hub.setCanPlay(userId, id, canPlay),
  );
  socket.on("connect:claim", (state) => hub.claim(userId, id, state));
  socket.on("connect:state", (patch) => hub.update(userId, id, patch));
  socket.on("connect:transfer", (data, ack) =>
    reply(ack, hub.transfer(userId, id, data ?? {})),
  );
  socket.on("connect:command", (data, ack) =>
    reply(ack, hub.command(userId, id, data ?? {})),
  );
  socket.on("disconnect", () => hub.disconnect(userId, id));
};
