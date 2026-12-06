/**
 * Cache Storage names shared by the page (downloads) and the service worker
 * (`frontend/sw/sw.ts`). Plain constants only: this file is compiled under both
 * the DOM and the WebWorker TS configs.
 */

/** Downloaded albums/playlists (.m4a + covers). Never expired by the SW. */
export const OFFLINE_MEDIA_CACHE = "moodify-offline-media-v1";

/**
 * Pre-2026-12 cache: downloads and streaming shared it, and Workbox expiration
 * evicted downloads from it. Read-only now (old downloads still resolve from
 * it); nothing writes here anymore.
 */
export const LEGACY_HLS_CACHE = "moodify-hls-assets-cache";

/** Former HLS streaming runtime cache; the SW deletes it on activate. */
export const LEGACY_STREAM_HLS_CACHE = "moodify-hls-stream-v2";

/** Covers/avatars seen while browsing (expiring). */
export const IMAGE_CACHE = "moodify-image-cache-v2";

/** Pre-rewrite image cache (may hold opaque entries). Read-only, never written. */
export const LEGACY_IMAGE_CACHE = "moodify-image-cache";
