/** Set in mobile/.env.local (see .env.example). Includes the /api suffix. */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:5002/api';

/** Bunny pull zone with the system covers (same value as the web's VITE_BUNNY_PULL_ZONE_HOSTNAME). */
export const CDN_HOSTNAME = process.env.EXPO_PUBLIC_CDN_HOSTNAME ?? 'moodify-private.b-cdn.net';
