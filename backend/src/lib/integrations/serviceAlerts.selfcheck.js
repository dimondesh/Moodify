// One email per outage, only to admins who switched it on.
// node src/lib/integrations/serviceAlerts.selfcheck.js
import assert from "node:assert/strict";
import { User } from "../../models/user.model.js";
import redisClient from "../core/redis.js";
import { alertAdmins } from "./serviceAlerts.service.js";

const flags = new Map();
redisClient.set = async (key, value) => (flags.has(key) ? null : (flags.set(key, value), "OK"));
redisClient.del = async (key) => Number(flags.delete(key));
let lookups = 0;
User.find = (query) => {
  assert.equal(query.serviceAlerts, true);
  assert.equal(query.role, "admin");
  lookups++;
  return { select: () => ({ lean: async () => [] }) };
};

process.env.NODE_ENV = "development";
await alertAdmins("gemini", "noCredits");
assert.equal(lookups, 0);

process.env.NODE_ENV = "production";
await Promise.all([alertAdmins("gemini", "noCredits"), alertAdmins("gemini", "noCredits")]);
await alertAdmins("gemini", "noCredits");
assert.equal(lookups, 1);
await alertAdmins("gemini", null);
await alertAdmins("gemini", "badKey");
assert.equal(lookups, 2);
console.log("serviceAlerts ok");
process.exit(0);
