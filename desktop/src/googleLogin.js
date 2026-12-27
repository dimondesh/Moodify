/**
 * "Continue with Google". Google refuses to sign in inside an app's window, so
 * the system browser opens its account chooser, and the answer comes back to
 * the app by its URL scheme (OAuth for native apps: PKCE, no secret).
 */
import { createHash, randomBytes } from "node:crypto";
import { net, shell } from "electron";

// The OAuth client of the iOS app (mobile/app.json); the backend knows it
// (GOOGLE_CLIENT_IDS). Its scheme is registered in package.json, "protocols",
// and on Windows in main.js.
const CLIENT = "1045637765876-d0datf6v08dcmq602dmoo8m5pd1lr0pl";
const CLIENT_ID = `${CLIENT}.apps.googleusercontent.com`;
export const GOOGLE_SCHEME = `com.googleusercontent.apps.${CLIENT}`;
const REDIRECT_URI = `${GOOGLE_SCHEME}:/oauth2redirect`;
const TIMEOUT_MS = 5 * 60_000;

const random = () => randomBytes(32).toString("base64url");

/** The sign-in under way. */
let pending = null;

function finish(settle) {
  clearTimeout(pending?.timer);
  pending = null;
  settle();
}

async function exchange(code, verifier) {
  const response = await net.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      code,
      code_verifier: verifier,
    }),
  });
  const { access_token: token, error } = await response.json();
  if (!token) throw new Error(`Google: ${error ?? response.status}`);
  return token;
}

/** Resolves with a Google access token. A new call replaces the one before. */
export function googleLogin(language) {
  if (pending) {
    const { reject } = pending;
    finish(() => reject(new Error("sign-in cancelled")));
  }
  return new Promise((resolve, reject) => {
    const state = random();
    const verifier = random();
    const timer = setTimeout(() => finish(() => reject(new Error("sign-in timed out"))), TIMEOUT_MS);
    pending = { state, verifier, resolve, reject, timer };

    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: "openid email profile",
      prompt: "select_account",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      ...(language ? { hl: language } : {}),
    }).toString();
    shell.openExternal(url.href).catch((e) => finish(() => reject(e)));
  });
}

/** A URL the system opened the app with. True: it answers the sign-in under way. */
export function handleGoogleRedirect(url) {
  if (!pending || !url.startsWith(`${REDIRECT_URI}?`)) return false;
  const params = new URLSearchParams(url.slice(REDIRECT_URI.length));
  const { state, verifier, resolve, reject } = pending;
  if (params.get("state") !== state) return false;
  const code = params.get("code");
  finish(() =>
    code
      ? exchange(code, verifier).then(resolve, reject)
      : reject(new Error(`Google: ${params.get("error")}`)),
  );
  return true;
}
