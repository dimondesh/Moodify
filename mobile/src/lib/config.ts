/** Set in mobile/.env.local (see .env.example). Includes the /api suffix. */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:5002/api';

/** Which versions are out: landing/public/releases.json. */
export const RELEASES_URL =
  process.env.EXPO_PUBLIC_RELEASES_URL ?? 'https://moodify-music.com/releases.json';

/** Bunny pull zone with the system covers (same value as the web's VITE_BUNNY_PULL_ZONE_HOSTNAME). */
export const CDN_HOSTNAME = process.env.EXPO_PUBLIC_CDN_HOSTNAME ?? 'moodify-private.b-cdn.net';

/**
 * OAuth client IDs (public, not secrets). iOS: the app's own client; web: the
 * same value as the web's VITE_GOOGLE_CLIENT_ID.
 */
export const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '';
export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';

/**
 * From developers.facebook.com (public): Instagram asks who shares to its Stories.
 * Without it the share sheet has no Stories button.
 */
export const FACEBOOK_APP_ID = process.env.EXPO_PUBLIC_FACEBOOK_APP_ID ?? '';

/** Socket.IO is served by the API process, at the root of the same origin. */
export const SOCKET_URL = process.env.EXPO_PUBLIC_SOCKET_URL ?? API_URL.replace(/\/api\/?$/, '');
