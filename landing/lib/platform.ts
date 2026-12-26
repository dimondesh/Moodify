export type Platform = "mac" | "android" | "iphone" | "web";

export function detect(): Platform {
  const { userAgent, maxTouchPoints } = navigator;
  if (/Android/.test(userAgent)) return "android";
  if (/iPhone|iPad/.test(userAgent)) return "iphone";
  // An iPad says it is a Mac.
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? "iphone" : "mac";
  return "web";
}
