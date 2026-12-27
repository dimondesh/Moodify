import redisClient from "../core/redis.js";
import { alertAdmins } from "./serviceAlerts.service.js";

/**
 * Whether the paid services that ingest depends on accept our keys. Kept in Redis, not Mongo:
 * keys are in each backend's own .env, so a bad one on a developer's machine must not count
 * for production.
 */
const KEY = "service-health";

export const SERVICES = ["deezer", "gemini"];

/** @returns {Promise<Record<string, { ok: boolean, reason: string|null, since: string|null, checkedAt: string|null }>>} */
export const getServiceHealth = async () => {
  const stored = redisClient.isReady ? await redisClient.hGetAll(KEY) : {};
  return Object.fromEntries(
    SERVICES.map((name) => [
      name,
      stored[name]
        ? JSON.parse(stored[name])
        : { ok: true, reason: null, since: null, checkedAt: null },
    ]),
  );
};

/**
 * @param {"deezer"|"gemini"} name
 * @param {string|null} reason why it refuses us, null when it works
 */
export const reportService = async (name, reason) => {
  // Scripts run without Redis.
  if (!redisClient.isReady) return;
  try {
    const previous = (await getServiceHealth())[name];
    const now = new Date().toISOString();
    const ok = !reason;
    await redisClient.hSet(
      KEY,
      name,
      JSON.stringify({
        ok,
        reason,
        since: previous.ok === ok && previous.since ? previous.since : now,
        checkedAt: now,
      }),
    );
    if (previous.ok !== ok) {
      console.warn(`[ServiceHealth] ${name} is ${ok ? "back" : `down: ${reason}`}`);
    }
    await alertAdmins(name, reason);
  } catch (err) {
    console.error("[ServiceHealth] Report failed:", err?.message || err);
  }
};

/** Why Gemini refuses the key; null for errors that pass by themselves (network, 429, 5xx). */
export const geminiRefusal = (error) => {
  const message = error?.message ?? "";
  if (error?.status === 402 || /credits are depleted/i.test(message)) return "noCredits";
  if ([401, 403].includes(error?.status) || /API_KEY_INVALID|API key not valid/i.test(message)) {
    return "badKey";
  }
  return null;
};

export const reportGeminiError = async (error) => {
  const reason = geminiRefusal(error);
  if (reason) await reportService("gemini", reason);
};
