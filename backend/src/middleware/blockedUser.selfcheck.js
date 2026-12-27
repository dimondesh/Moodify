// A blocked account must get no access, and an admin must stay unblockable.
// Run: cd backend && node src/middleware/blockedUser.selfcheck.js
import assert from "node:assert/strict";
import { User } from "../models/user.model.js";
import { signAccessToken } from "../lib/core/jwt.js";
import { attachUserIfPresent, protectRoute } from "./auth.middleware.js";
import { identifyUser } from "./identifyUser.middleware.js";
import { setUserBlocked } from "../controller/adminUsers.controller.js";

process.env.JWT_SECRET = "selfcheck-secret";
const id = "0123456789abcdef01234567";

let stored;
User.findById = () => ({ select: () => ({ lean: async () => stored }) });
let written = 0;
User.updateOne = async () => written++;

const run = async (handler, extra = {}) => {
  const req = {
    headers: { authorization: `Bearer ${signAccessToken(id, "a@b.c")}` },
    ...extra,
  };
  const out = { req, status: null, body: null, passed: false };
  const res = {
    status(code) {
      out.status = code;
      return this;
    },
    json(body) {
      out.body = body;
      return this;
    },
  };
  await handler(req, res, () => (out.passed = true));
  return out;
};

stored = { _id: id, email: "a@b.c", role: "user", blockedAt: null };
assert.equal((await run(protectRoute)).passed, true);

stored.blockedAt = new Date();
const refused = await run(protectRoute);
assert.equal(refused.passed, false);
assert.equal(refused.status, 401);
assert.equal(refused.body.code, "ACCOUNT_BLOCKED");
for (const guest of [attachUserIfPresent, identifyUser]) {
  const out = await run(guest);
  assert.equal(out.passed, true);
  assert.equal(out.req.user, undefined);
}

const block = { params: { id }, body: { blocked: true } };
stored = { _id: id, role: "admin" };
assert.equal((await run(setUserBlocked, block)).status, 403);
assert.equal(written, 0);

stored = { _id: id, role: "user" };
let kicked = null;
const io = { in: (room) => ({ disconnectSockets: () => (kicked = room) }) };
assert.equal((await run(setUserBlocked, { ...block, io })).status, 200);
assert.equal(written, 1);
assert.equal(kicked, id);

console.log("blockedUser.selfcheck: ok");
process.exit(0);
