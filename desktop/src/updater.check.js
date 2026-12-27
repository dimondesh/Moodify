// Versions are compared as numbers, and "Update" takes the version that is out
// when it is pressed, not the one found earlier. Run: npx electron src/updater.check.js
import assert from "node:assert/strict";
import { app } from "electron";
import { createServer } from "node:http";

let out = "98.0.0";
const server = createServer((_request, response) => response.end(JSON.stringify({ mac: { version: out, zip: {} }, windows: { version: out } })));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
process.env.MOODIFY_RELEASES_URL = `http://127.0.0.1:${server.address().port}`;
const { checkForUpdate, installUpdate, isNewer, updateState } = await import("./updater.js");

assert.equal(isNewer("1.10.0", "1.9.9"), true);
assert.equal(isNewer("1.1.0", "1.1.0"), false);
assert.equal(isNewer("1.0.9", "1.1.0"), false);
assert.equal(isNewer("2.0.0", "1.9.9"), true);

// Not awaited here: Electron is only ready once this module has run.
app
  .whenReady()
  .then(async () => {
    assert.equal(await checkForUpdate(), true);
    assert.equal(updateState().version, "98.0.0");
    out = "99.0.0";
    // Fails right after: only the built app can be updated.
    await installUpdate(() => {});
    assert.deepEqual(updateState(), { version: "99.0.0", status: "failed", progress: 0 });
    console.log("ok");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
