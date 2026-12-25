// Guards against brute force of passwords and email codes. Needs a local Redis.
// Run: cd backend && node src/lib/users/authRateLimit.selfcheck.js
import assert from "node:assert/strict";
import redisClient, { connectRedis } from "../core/redis.js";
import { takeAuthAttemptSlot } from "./authRateLimit.js";

await connectRedis();
const email = `selfcheck-${Date.now()}@example.test`;
const guess = (ip, n) =>
  Promise.all(Array.from({ length: n }, () => takeAuthAttemptSlot("reset", email, ip)));
const allowed = (slots) => slots.filter((s) => s.allowed).length;

assert.ok(allowed(await guess("ip1", 30)) <= 5, "one IP passes its limit");
const owner = await takeAuthAttemptSlot("reset", email, "owner");
assert.equal(owner.allowed, true, "one IP locks everyone out");

let total = 6;
for (const ip of ["ip2", "ip3", "ip4", "ip5", "ip6"]) total += allowed(await guess(ip, 5));
assert.equal(total, 20, "changing IP passes the address limit");
const refused = await takeAuthAttemptSlot("reset", email, "ip7");
assert.equal(refused.allowed, false);
assert.ok(refused.retryAfterSeconds > 0 && refused.retryAfterSeconds <= 900);
assert.equal((await takeAuthAttemptSlot("verify-email", email, "ip1")).allowed, true);

for (let i = 0; i < 30; i++) {
  const slot = await takeAuthAttemptSlot("login", email, "ip1");
  assert.equal(slot.allowed, true, "successful logins are counted");
  await slot.release();
}

await redisClient.del(await redisClient.keys(`ratelimit:auth:*:${email}*`));
await redisClient.quit();
console.log("authRateLimit selfcheck OK");
