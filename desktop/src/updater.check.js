// Versions are compared as numbers. Run: npx electron src/updater.check.js
import assert from "node:assert/strict";
import { app } from "electron";
import { isNewer } from "./updater.js";

assert.equal(isNewer("1.10.0", "1.9.9"), true);
assert.equal(isNewer("1.1.0", "1.1.0"), false);
assert.equal(isNewer("1.0.9", "1.1.0"), false);
assert.equal(isNewer("2.0.0", "1.9.9"), true);
console.log("ok");
app.quit();
