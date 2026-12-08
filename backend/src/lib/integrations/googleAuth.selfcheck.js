/**
 * Guards against accepting a Google access token issued to another app.
 * Run: cd backend && node src/lib/integrations/googleAuth.selfcheck.js
 */
import assert from "node:assert/strict";
import { fetchGoogleProfile } from "./googleAuth.service.js";

let audience;
globalThis.fetch = async (url) => ({
  ok: true,
  json: async () =>
    String(url).includes("tokeninfo") ? { aud: audience } : { sub: "1" },
});
console.warn = () => {};

process.env.GOOGLE_CLIENT_IDS = "web-client, ios-client";
audience = "web-client";
assert.deepEqual(await fetchGoogleProfile("t"), { sub: "1" });

audience = "someone-else";
assert.equal(await fetchGoogleProfile("t"), null);

process.env.GOOGLE_CLIENT_IDS = "";
audience = "web-client";
assert.equal(await fetchGoogleProfile("t"), null);

console.log("googleAuth selfcheck ok");
