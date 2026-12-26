import { Workbox } from "workbox-window";
import { usePlayerStore } from "@/stores/usePlayerStore";
import { useUpdateStore } from "@/stores/useUpdateStore";

/** A window can stay open for days: look for a new version from time to time. */
const CHECK_EVERY_MS = 60 * 60_000;
/** An update found this soon after the start reloads at once: nothing is lost yet. */
const STARTUP_MS = 10_000;

/**
 * Same lifecycle as vite-plugin-pwa `registerType: "autoUpdate"`, but never
 * forces `location.reload()` while offline. iOS standalone PWA cold-starts
 * without network often break on that reload (blank white screen).
 * Later than at the start it doesn't reload either, which would cut the music:
 * UpdateButton offers it.
 */
export function registerPwaAutoUpdate(): void {
  // vite-plugin-pwa has devOptions.enabled: false — /sw.js is not served in dev
  // and Vite's SPA fallback returns index.html (text/html), which breaks registration.
  if (import.meta.env.DEV) return;
  if (!("serviceWorker" in navigator)) return;

  const scopePath = import.meta.env.BASE_URL || "/";
  const swRoot = new URL(scopePath, self.location.origin).href;
  const swUrl = new URL("sw.js", swRoot).href;

  const wb = new Workbox(swUrl, { scope: scopePath });

  wb.addEventListener("activated", (event) => {
    if (!event.isUpdate && !event.isExternal) return;
    if (!navigator.onLine) return;
    if (performance.now() < STARTUP_MS && !usePlayerStore.getState().isPlaying) {
      window.location.reload();
    } else {
      useUpdateStore.setState({ pageReady: true });
    }
  });

  void wb.register({ immediate: true });

  let checkedAt = Date.now();
  const check = () => {
    if (!navigator.onLine || Date.now() - checkedAt < CHECK_EVERY_MS) return;
    checkedAt = Date.now();
    wb.update().catch(() => {});
  };
  setInterval(check, CHECK_EVERY_MS);
  // Timers sleep with the computer and in background tabs.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
}
