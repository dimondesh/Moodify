/**
 * Real connectivity check. `navigator.onLine` only says "there is a network
 * interface": Wi-Fi without internet, captive portals and Safari often report
 * `true` while every request hangs. We confirm with tiny no-cors probes to
 * the API host and the media CDN (any HTTP answer, even 404, means reachable).
 *
 * Kept free of store imports so lib/axios can use it without an import cycle.
 */

const PROBE_TIMEOUT_MS = 5000;

const originOf = (url: string | undefined): string | null => {
  if (!url) return null;
  try {
    return new URL(url, window.location.origin).origin;
  } catch {
    return null;
  }
};

/**
 * API host + media CDN. Both must answer: the API alone is not enough (a local
 * or degraded API can respond while nothing else works, and without the CDN
 * nothing streams), and Safari often keeps navigator.onLine === true.
 */
const probeTargets = (): string[] => {
  const cdnHost = (import.meta.env.VITE_BUNNY_PULL_ZONE_HOSTNAME || "").replace(
    /^https?:\/\//,
    "",
  );
  const targets = new Set<string>();
  const api = originOf(import.meta.env.VITE_API_URL);
  if (api) targets.add(api);
  const cdn = cdnHost ? originOf(`https://${cdnHost}`) : null;
  if (cdn) targets.add(cdn);
  if (targets.size === 0) targets.add(window.location.origin);
  return Array.from(targets);
};

const probeOne = async (origin: string): Promise<boolean> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    // no-cors: any HTTP answer (even 404 / no CORS headers) resolves.
    await fetch(`${origin}/?_probe=${Date.now()}`, {
      method: "HEAD",
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

let inFlight: Promise<boolean> | null = null;

export function probeConnectivity(): Promise<boolean> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return Promise.resolve(false);
  }
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const results = await Promise.all(probeTargets().map(probeOne));
      const ok = results.every(Boolean);
      if (ok) notifyNetworkSuccess();
      return ok;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

let lastNetworkSuccessAt = 0;

/** Called when a real request got an HTTP answer: proves we're online for free. */
export function notifyNetworkSuccess(): void {
  lastNetworkSuccessAt = Date.now();
}

export function msSinceNetworkSuccess(): number {
  return Date.now() - lastNetworkSuccessAt;
}

type Listener = () => void;
const failureListeners = new Set<Listener>();

/** Called by the HTTP layer when a request failed without any response. */
export function notifyNetworkFailure(): void {
  failureListeners.forEach((l) => {
    try {
      l();
    } catch {
      // ignore
    }
  });
}

export function onNetworkFailure(listener: Listener): () => void {
  failureListeners.add(listener);
  return () => failureListeners.delete(listener);
}
