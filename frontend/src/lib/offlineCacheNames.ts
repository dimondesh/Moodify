/**
 * Cache Storage names shared by the page (downloads) and the service worker
 * (`frontend/sw/sw.ts`). Plain constants only: this file is compiled under both
 * the DOM and the WebWorker TS configs.
 */

/** Downloaded albums/playlists (HLS + covers). Never expired by the SW. */
export const OFFLINE_MEDIA_CACHE = "moodify-offline-media-v1";

/**
 * Pre-2026-12 cache: downloads and streaming shared it, and Workbox expiration
 * evicted downloads from it. Read-only now (old downloads still resolve from
 * it); nothing writes here anymore.
 */
export const LEGACY_HLS_CACHE = "moodify-hls-assets-cache";

/** Streaming runtime cache (expiring). */
export const STREAM_HLS_CACHE = "moodify-hls-stream-v2";

/** Covers/avatars seen while browsing (expiring). */
export const IMAGE_CACHE = "moodify-image-cache-v2";

/** Pre-rewrite image cache (may hold opaque entries). Read-only, never written. */
export const LEGACY_IMAGE_CACHE = "moodify-image-cache";

export const isHlsAssetPath = (pathname: string): boolean =>
  pathname.endsWith(".m3u8") ||
  pathname.endsWith(".ts") ||
  pathname.endsWith(".m4s") ||
  pathname.endsWith(".aac") ||
  pathname.endsWith(".key");
