// Which Gemini errors turn album requests off.
// Run: cd backend && node src/lib/integrations/serviceHealth.selfcheck.js
import assert from "node:assert/strict";
import { geminiRefusal } from "./serviceHealth.service.js";

const error = (status, message = "") => Object.assign(new Error(message), { status });

assert.equal(geminiRefusal(error(402, "Your prepayment credits are depleted.")), "noCredits");
assert.equal(geminiRefusal(error(429, "Your prepayment credits are depleted.")), "noCredits");
assert.equal(geminiRefusal(error(403)), "badKey");
assert.equal(geminiRefusal(error(400, "API key not valid. [API_KEY_INVALID]")), "badKey");
// These pass by themselves.
assert.equal(geminiRefusal(error(429, "Too many requests")), null);
assert.equal(geminiRefusal(error(503)), null);
assert.equal(geminiRefusal(error(400, "Bad schema")), null);
assert.equal(geminiRefusal(new Error("fetch failed")), null);

console.log("serviceHealth selfcheck ok");
process.exit(0);
