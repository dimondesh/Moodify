import { randomUUID } from "crypto";
import redisClient from "./redis.js";

/**
 * Take a slot in a sliding window of `limit` actions per `windowMs`.
 * @returns {Promise<{ allowed: true, release: () => Promise<unknown> } | { allowed: false, retryAfterSeconds: number }>}
 */
export const takeRateLimitSlot = async (key, { limit, windowMs }) => {
  const now = Date.now();
  const member = randomUUID();

  const [, , count] = await redisClient
    .multi()
    .zRemRangeByScore(key, 0, now - windowMs)
    .zAdd(key, { score: now, value: member })
    .zCard(key)
    .pExpire(key, windowMs)
    .exec();

  const release = () => redisClient.zRem(key, member);
  if (Number(count) <= limit) return { allowed: true, release };

  await release();
  const [oldest] = await redisClient.zRangeWithScores(key, 0, 0);
  const freeAt = (oldest?.score ?? now) + windowMs;
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((freeAt - now) / 1000)),
  };
};
