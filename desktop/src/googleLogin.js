/**
 * "Continue with Google": Google refuses to sign in inside an app's window, so
 * the site's /desktop-login page does it in the system browser and hands the
 * access token to a one-time server on this machine.
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { shell } from "electron";

const TIMEOUT_MS = 5 * 60_000;
const MAX_BODY = 8192;

const page = (text) => {
  // The token is in the hash: not sent with the request, gone from the history at once.
  const script = `
    const body = location.hash.slice(1);
    history.replaceState(null, "", "/");
    const show = (id) => (document.getElementById(id).hidden = false);
    fetch("/token", { method: "POST", body })
      .then((r) => show(r.ok ? "ok" : "failed"), () => show("failed"));`;
  return `<!doctype html><meta charset="utf-8"><title>Moodify</title>
<style>body{background:#0f0f0f;color:#fff;font:16px -apple-system,sans-serif;display:grid;place-items:center;height:100vh;margin:0}</style>
<p id="ok" hidden>${text.signedIn}</p><p id="failed" hidden>${text.signInFailed}</p>
<script>${script}</script>`;
};

let cancel = null;

/** Resolves with a Google access token. A new call replaces the one before. */
export function googleLogin(appUrl, text) {
  cancel?.();
  return new Promise((resolve, reject) => {
    const state = randomBytes(24).toString("base64url");
    let host = "";

    const server = createServer((req, res) => {
      // Only this machine's browser, at this address (no DNS rebinding).
      if (req.headers.host !== host) return res.writeHead(403).end();
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return res.end(page(text));
      }
      if (req.method !== "POST" || req.url !== "/token") return res.writeHead(404).end();
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on("end", () => {
        const params = new URLSearchParams(body);
        const token = params.get("token");
        if (params.get("state") !== state || !token) return res.writeHead(400).end();
        res.writeHead(204).end();
        finish(() => resolve(token));
      });
    });

    const finish = (settle) => {
      clearTimeout(timer);
      if (cancel === stop) cancel = null;
      server.close();
      settle();
    };
    const stop = () => finish(() => reject(new Error("sign-in cancelled")));
    const timer = setTimeout(stop, TIMEOUT_MS);
    cancel = stop;

    server.on("error", (e) => finish(() => reject(e)));
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      host = `127.0.0.1:${port}`;
      const url = new URL("/desktop-login", appUrl);
      url.search = new URLSearchParams({ port: String(port), state }).toString();
      void shell.openExternal(url.href);
    });
  });
}
