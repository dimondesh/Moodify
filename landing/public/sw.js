/**
 * The web player lived on this domain, and its service worker still answers
 * every page here from its cache. Browsers fetch this file as its update: it
 * removes that worker and its caches, then loads the open pages again, now
 * from the network. Keep it for as long as old visitors may come back.
 */
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({ type: "window" });
      await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
      await self.registration.unregister();
      await Promise.all(pages.map((page) => page.navigate(page.url).catch(() => null)));
    })(),
  );
});
