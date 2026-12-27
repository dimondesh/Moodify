import { useSyncExternalStore } from "react";

export type Platform = "mac" | "windows" | "android" | "iphone" | "web";

/** Set when the browser tells that the Mac has an Intel processor; the app is for Apple silicon only. */
let intel = false;

function detect(): Platform {
  const { userAgent, maxTouchPoints } = navigator;
  if (/Android/.test(userAgent)) return "android";
  if (/iPhone|iPad/.test(userAgent)) return "iphone";
  // An iPad says it is a Mac.
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? "iphone" : intel ? "web" : "mac";
  if (/Windows NT/.test(userAgent)) return "windows";
  return "web";
}

interface UserAgentData {
  platform: string;
  getHighEntropyValues(hints: string[]): Promise<{ architecture?: string }>;
}

/** Only Chromium tells the processor, and only when asked. */
function subscribe(changed: () => void) {
  const data = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;
  if (data?.platform === "macOS" && !intel) {
    data
      .getHighEntropyValues(["architecture"])
      .then(({ architecture }) => {
        if (architecture !== "x86") return;
        intel = true;
        changed();
      })
      .catch(() => {});
  }
  return () => {};
}

export const usePlatform = () => useSyncExternalStore<Platform>(subscribe, detect, () => "web");
