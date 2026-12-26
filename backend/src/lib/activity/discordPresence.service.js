import crypto from "crypto";
import { DiscordLink } from "../../models/discordLink.model.js";
import { Song } from "../../models/song.model.js";
import { User } from "../../models/user.model.js";
import "../../models/album.model.js";
import "../../models/artist.model.js";
import redisClient from "../core/redis.js";
import { getLargeImageUrl } from "../media/imageVariants.service.js";
import {
  deleteHeadlessSession,
  exchangeCode,
  getAuthorizeUrl,
  getDiscordUser,
  isDiscordConfigured,
  putHeadlessSession,
  refreshTokens,
  revokeToken,
} from "../integrations/discord.service.js";
import { buildActivity, createDiscordPresence } from "./discordPresenceEngine.js";

const STATE_TTL_SEC = 10 * 60;
const stateKey = (state) => `discord:oauth:${state}`;
/** After a restart: time for the players to reconnect and say what plays. */
const BOOT_DELAY_MS = 30_000;
const REFRESH_AHEAD_MS = 5 * 60_000;

// --- Token storage ---

const encryptionKey = () =>
  crypto
    .createHash("sha256")
    .update(`discord-tokens:${process.env.JWT_SECRET}`)
    .digest();

const encrypt = (value) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
};

const decrypt = (value) => {
  const raw = Buffer.from(value, "base64");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    raw.subarray(0, 12),
  );
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([
    decipher.update(raw.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
};

const encryptTokens = (tokens) => ({
  accessToken: encrypt(tokens.accessToken),
  refreshToken: encrypt(tokens.refreshToken),
  expiresAt: tokens.expiresAt,
});

// --- Presence ---

/** Runs `call` with a valid access token of the user. */
async function withToken(userId, call) {
  const link = await DiscordLink.findOne({ user: userId });
  if (!link) throw new Error("Discord is not connected");

  const refresh = async () => {
    let tokens;
    try {
      tokens = await refreshTokens(decrypt(link.refreshToken));
    } catch (error) {
      if (error.code === "invalid_grant") {
        // They removed Moodify in Discord's settings.
        await presenceOff(userId);
      }
      throw error;
    }
    link.set(encryptTokens(tokens));
    await link.save();
    return tokens.accessToken;
  };

  if (link.expiresAt.getTime() - Date.now() < REFRESH_AHEAD_MS) {
    return call(await refresh());
  }
  try {
    return await call(decrypt(link.accessToken));
  } catch (error) {
    if (error.status !== 401) throw error;
    return call(await refresh());
  }
}

const presence = createDiscordPresence({
  describe: async (userId, playback) => {
    const [user, song] = await Promise.all([
      User.findById(userId).select("isAnonymous").lean(),
      Song.findById(playback.songId)
        .select("title artist albumId images duration")
        .populate({ path: "artist", select: "name" })
        .populate({ path: "albumId", select: "title images" })
        .lean(),
    ]);
    if (!user || user.isAnonymous || !song) return null;
    return buildActivity(
      {
        id: String(song._id),
        title: song.title,
        artists: song.artist.map((a) => a.name).join(", "),
        artistId: song.artist[0] && String(song.artist[0]._id),
        album: song.albumId?.title,
        coverUrl:
          getLargeImageUrl(song.images) ??
          getLargeImageUrl(song.albumId?.images),
        duration: song.duration,
      },
      playback,
      process.env.CLIENT_ORIGIN_URL,
    );
  },
  put: (userId, sessionToken, activity) =>
    withToken(userId, (token) =>
      putHeadlessSession(token, sessionToken, activity),
    ),
  remove: (userId, sessionToken) =>
    withToken(userId, (token) => deleteHeadlessSession(token, sessionToken)),
  saveSession: (userId, sessionToken) =>
    DiscordLink.updateOne({ user: userId }, { sessionToken }),
});

/** The connection stopped working: forget it, without calling Discord. */
async function presenceOff(userId) {
  // Not awaited: this may run inside the engine's own call.
  void presence.unlink(String(userId));
  await DiscordLink.deleteOne({ user: userId });
}

/** The player state of the user's active device (connectHub), or null. */
export function setDiscordPlayback(userId, state) {
  const songId = state?.currentSong?._id;
  const playing = state?.isPlaying && /^[a-f\d]{24}$/i.test(songId);
  presence.setPlayback(
    String(userId),
    playing
      ? {
          songId,
          position: Number.isFinite(state.position) ? state.position : 0,
          rate: state.rate > 0 ? state.rate : 1,
          at: Date.now(),
        }
      : null,
  );
}

export const refreshDiscordPresence = (userId) =>
  presence.refresh(String(userId));

export async function startDiscordPresence() {
  if (!isDiscordConfigured()) return;
  const links = await DiscordLink.find().select("user sessionToken").lean();
  for (const { user, sessionToken } of links) {
    presence.link(String(user), sessionToken, BOOT_DELAY_MS);
  }
}

// --- Connecting ---

export async function getDiscordStatus(userId) {
  if (!isDiscordConfigured()) {
    return { available: false, connected: false, username: null };
  }
  const link = await DiscordLink.findOne({ user: userId })
    .select("username")
    .lean();
  return {
    available: true,
    connected: Boolean(link),
    username: link?.username ?? null,
  };
}

/** `app`: started in the mobile app, the callback page returns there. */
export async function startDiscordConnect(userId, { app }) {
  const state = `${app ? "app" : "web"}.${crypto.randomBytes(24).toString("hex")}`;
  await redisClient.set(stateKey(state), String(userId), { EX: STATE_TTL_SEC });
  return getAuthorizeUrl(state);
}

/** False when the link was not started by this user, or is too old. */
export async function finishDiscordConnect(userId, { code, state }) {
  // GETDEL needs Redis 6.2, and production runs 6.0.
  const key = stateKey(state);
  const [startedBy] = await redisClient.multi().get(key).del(key).exec();
  if (startedBy !== String(userId)) return false;

  const tokens = await exchangeCode(code);
  const discordUser = await getDiscordUser(tokens.accessToken).catch(() => null);
  await disconnectDiscord(userId);
  await DiscordLink.create({
    user: userId,
    username: discordUser?.global_name || discordUser?.username || null,
    ...encryptTokens(tokens),
  });
  presence.link(String(userId));
  return true;
}

export async function disconnectDiscord(userId) {
  const engineSession = await presence.unlink(String(userId));
  const link = await DiscordLink.findOne({ user: userId }).lean();
  if (!link) return;
  const sessionToken = engineSession ?? link.sessionToken;
  // Best effort: the status also expires on its own.
  try {
    if (sessionToken) {
      await withToken(userId, (token) =>
        deleteHeadlessSession(token, sessionToken),
      );
    }
    const current = await DiscordLink.findOne({ user: userId }).lean();
    if (current) await revokeToken(decrypt(current.refreshToken));
  } catch (error) {
    console.warn("[Discord] Disconnect:", error.message);
  }
  await DiscordLink.deleteOne({ user: userId });
}
