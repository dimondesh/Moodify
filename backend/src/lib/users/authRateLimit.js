import { takeRateLimitSlot } from "../core/rateLimit.js";

const WINDOW_MS = 15 * 60 * 1000;

/**
 * Guesses at a password or a six-digit email code, counted for unknown
 * addresses too.
 * Per address and IP, so a stranger can't use up the owner's attempts, and
 * per address, so changing IP doesn't give unlimited guesses.
 * @param {"login" | "verify-email" | "reset"} purpose
 */
export const takeAuthAttemptSlot = async (purpose, email, ip) => {
  const key = `ratelimit:auth:${purpose}:${email}`;
  const own = await takeRateLimitSlot(`${key}:${ip}`, { limit: 5, windowMs: WINDOW_MS });
  if (!own.allowed) return own;
  const total = await takeRateLimitSlot(key, { limit: 20, windowMs: WINDOW_MS });
  if (!total.allowed) {
    await own.release();
    return total;
  }
  return { allowed: true, release: () => Promise.all([own.release(), total.release()]) };
};
