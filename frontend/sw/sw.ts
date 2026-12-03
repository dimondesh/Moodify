/// <reference lib="webworker" />
/**
 * Moodify service worker (vite-plugin-pwa `injectManifest`).
 *
 * Why a hand-written SW instead of generateSW runtimeCaching:
 * - Downloads live in their own cache (OFFLINE_MEDIA_CACHE) that nothing here
 *   ever expires. Before, they shared the streaming cache and Workbox
 *   expiration (maxEntries / maxAgeSeconds by `Date` header) evicted them.
 * - Opaque (status 0) responses are never stored. A cached opaque response
 *   served to a CORS request (hls.js XHR, fetch) is a network error
 *   ("response served by service worker is opaque").
 * - Lookups use ignoreVary: CDN `Vary: Origin` made <img> (no Origin header)
 *   miss entries stored by fetch()/XHR, especially in Safari.
 * - Range requests get a 206 sliced from the cached body (Safari media).
 */
import {
  precacheAndRoute,
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
} from "workbox-precaching";
import { registerRoute, NavigationRoute } from "workbox-routing";
import { clientsClaim } from "workbox-core";
import { CacheExpiration } from "workbox-expiration";
import { createPartialResponse } from "workbox-range-requests";
import {
  OFFLINE_MEDIA_CACHE,
  LEGACY_HLS_CACHE,
  STREAM_HLS_CACHE,
  IMAGE_CACHE,
  LEGACY_IMAGE_CACHE,
  isHlsAssetPath,
} from "../src/lib/offlineCacheNames";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

// Same lifecycle as registerType "autoUpdate".
void self.skipWaiting();
clientsClaim();

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// SPA: every navigation gets the precached shell, online or offline.
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html")));

const MATCH_OPTS: CacheQueryOptions = { ignoreVary: true };

const streamExpiration = new CacheExpiration(STREAM_HLS_CACHE, {
  maxEntries: 3000,
  maxAgeSeconds: 14 * 24 * 60 * 60,
});
const imageExpiration = new CacheExpiration(IMAGE_CACHE, {
  maxEntries: 1500,
  maxAgeSeconds: 30 * 24 * 60 * 60,
});

/** Origins that answered a CORS re-fetch with a CORS failure. */
const nonCorsOrigins = new Set<string>();

async function matchIn(
  cacheName: string,
  url: string,
): Promise<Response | undefined> {
  if (!(await caches.has(cacheName))) return undefined;
  const cache = await caches.open(cacheName);
  return cache.match(url, MATCH_OPTS);
}

/**
 * First hit across caches. Opaque entries (legacy caches stored some) are only
 * usable by no-cors requests (<img>); handing one to a cors request (hls.js,
 * fetch) is a network error, so skip them there.
 */
async function matchFirst(
  cacheNames: string[],
  url: string,
  mode: RequestMode,
): Promise<Response | undefined> {
  for (const name of cacheNames) {
    const hit = await matchIn(name, url);
    if (!hit) continue;
    if (hit.type === "opaque" && mode !== "no-cors") continue;
    return hit;
  }
  return undefined;
}

/** Same CDN cover in another size: `<stem>_<size>.webp`. */
function sizeVariants(url: string): string[] {
  const m = url.match(/^(.*)_(\d{2,4})\.(webp|jpe?g|png)(\?.*)?$/i);
  if (!m) return [];
  const [, stem, size, ext, query = ""] = m;
  return ["640", "300", "64"]
    .filter((s) => s !== size)
    .map((s) => `${stem}_${s}.${ext}${query}`);
}

/**
 * Fetch so that the result is cacheable: no-cors requests to a CORS-capable
 * origin are re-issued in cors mode (a cors response also satisfies the
 * original no-cors request). Falls back to the original request.
 */
async function fetchCacheable(
  request: Request,
): Promise<{ response: Response; cacheable: boolean }> {
  const url = new URL(request.url);
  if (request.mode === "no-cors" && !nonCorsOrigins.has(url.origin)) {
    try {
      const response = await fetch(request.url, {
        mode: "cors",
        credentials: "omit",
      });
      return { response, cacheable: response.ok };
    } catch (err) {
      // A TypeError here is either "offline" or "no CORS headers". Try the
      // original request; if that works, the origin simply lacks CORS.
      try {
        const response = await fetch(request);
        nonCorsOrigins.add(url.origin);
        return { response, cacheable: false };
      } catch {
        throw err;
      }
    }
  }
  const response = await fetch(request);
  return {
    response,
    cacheable: response.ok && response.type !== "opaque",
  };
}

/** Tell the page a media fetch failed at the network level (offline signal). */
async function reportNetworkFailure(clientId: string): Promise<void> {
  try {
    const targets = clientId
      ? [await self.clients.get(clientId)]
      : await self.clients.matchAll({ type: "window" });
    for (const client of targets) {
      client?.postMessage({ type: "moodify-network-failure" });
    }
  } catch {
    // ignore
  }
}

async function respond(request: Request, hit: Response): Promise<Response> {
  if (request.headers.has("range")) {
    return createPartialResponse(request, hit);
  }
  return hit;
}

async function handleMedia(
  event: FetchEvent,
  kind: "hls" | "image",
): Promise<Response> {
  const { request } = event;
  const url = request.url;
  const readCaches =
    kind === "hls"
      ? [OFFLINE_MEDIA_CACHE, LEGACY_HLS_CACHE, STREAM_HLS_CACHE]
      : // LEGACY_IMAGE_CACHE: covers of downloads made before the SW rewrite.
        [OFFLINE_MEDIA_CACHE, IMAGE_CACHE, LEGACY_IMAGE_CACHE, LEGACY_HLS_CACHE];

  const hit = await matchFirst(readCaches, url, request.mode);
  if (hit) {
    if (kind === "hls" && (await caches.has(STREAM_HLS_CACHE))) {
      event.waitUntil(streamExpiration.updateTimestamp(url).catch(() => {}));
    }
    return respond(request, hit);
  }

  try {
    const { response, cacheable } = await fetchCacheable(request);
    if (cacheable && !request.headers.has("range")) {
      const cacheName = kind === "hls" ? STREAM_HLS_CACHE : IMAGE_CACHE;
      const expiration = kind === "hls" ? streamExpiration : imageExpiration;
      const copy = response.clone();
      event.waitUntil(
        (async () => {
          const cache = await caches.open(cacheName);
          await cache.put(url, copy);
          await expiration.updateTimestamp(url);
          await expiration.expireEntries();
        })().catch(() => {}),
      );
    }
    return response;
  } catch (err) {
    event.waitUntil(reportNetworkFailure(event.clientId));
    if (kind === "image") {
      for (const alt of sizeVariants(url)) {
        const altHit = await matchFirst(readCaches, alt, request.mode);
        if (altHit) return altHit;
      }
    }
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  // Downloader / connectivity probes (fetch with cache: "no-store"): straight
  // to the network. Otherwise every downloaded segment was also copied into
  // the streaming cache and occupied storage twice.
  if (request.cache === "no-store") return;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return;

  if (isHlsAssetPath(url.pathname) && url.origin !== self.location.origin) {
    event.respondWith(handleMedia(event, "hls"));
    return;
  }
  if (request.destination === "image" && url.origin !== self.location.origin) {
    event.respondWith(handleMedia(event, "image"));
  }
});
