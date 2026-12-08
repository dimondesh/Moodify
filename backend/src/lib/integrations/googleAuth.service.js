/**
 * Google sign-in tokens. Both kinds must be issued to one of our own OAuth
 * clients (GOOGLE_CLIENT_IDS, comma-separated): otherwise a token the user gave
 * to any other app would sign that app into their account.
 */
import { OAuth2Client } from "google-auth-library";

const googleClient = new OAuth2Client();

function ourClientIds() {
  const ids = (process.env.GOOGLE_CLIENT_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (!ids.length) {
    console.warn("GOOGLE_CLIENT_IDS is not set; Google sign-in is rejected.");
  }
  return ids;
}

/** Native apps send an ID token. Returns its claims, or null if it is not ours. */
export async function verifyGoogleIdToken(idToken) {
  const audience = ourClientIds();
  if (!audience.length) return null;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken, audience });
    return ticket.getPayload() ?? null;
  } catch (error) {
    console.warn("Google ID token rejected:", error.message);
    return null;
  }
}

/** The web sends an OAuth access token. Returns the profile, or null if it is not ours. */
export async function fetchGoogleProfile(accessToken) {
  const clientIds = ourClientIds();
  if (!clientIds.length) return null;

  const infoRes = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
  );
  if (!infoRes.ok) return null;
  const { aud } = await infoRes.json();
  if (!clientIds.includes(aud)) {
    console.warn("Google access token was issued to another client:", aud);
    return null;
  }

  const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return profileRes.ok ? profileRes.json() : null;
}
