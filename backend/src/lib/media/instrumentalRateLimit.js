import { takeRateLimitSlot } from "../core/rateLimit.js";

/** New separations per user. */
export const takeInstrumentalSlot = (userId) =>
  takeRateLimitSlot(`ratelimit:instrumental:${userId}`, {
    limit: 3,
    windowMs: 5 * 60 * 1000,
  });
