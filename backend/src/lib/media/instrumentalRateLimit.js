import { randomUUID } from "crypto";
import redisClient from "../core/redis.js";

export const INSTRUMENTAL_LIMIT = 3;
export const INSTRUMENTAL_WINDOW_MS = 5 * 60 * 1000;

/**
 * Sliding window over new separations per user.
 * @returns {Promise<{ allowed: true, release: () => Promise<unknown> } | { allowed: false, retryAfterSeconds: number }>}
 */
export const takeInstrumentalSlot = async (userId) => {
  const key = `ratelimit:instrumental:${userId}`;
  const now = Date.now();
  const member = randomUUID();

  const [, , count] = await redisClient
    .multi()
    .zRemRangeByScore(key, 0, now - INSTRUMENTAL_WINDOW_MS)
    .zAdd(key, { score: now, value: member })
    .zCard(key)
    .pExpire(key, INSTRUMENTAL_WINDOW_MS)
    .exec();

  const release = () => redisClient.zRem(key, member);
  if (Number(count) <= INSTRUMENTAL_LIMIT) return { allowed: true, release };

  await release();
  const [oldest] = await redisClient.zRangeWithScores(key, 0, 0);
  const freeAt = (oldest?.score ?? now) + INSTRUMENTAL_WINDOW_MS;
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((freeAt - now) / 1000)),
  };
};
