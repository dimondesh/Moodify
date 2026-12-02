/** iPhone / iPod / iPad including iPadOS desktop-UA (Macintosh + touch). */
export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ reports as MacIntel
  return (
    navigator.platform === "MacIntel" &&
    typeof navigator.maxTouchPoints === "number" &&
    navigator.maxTouchPoints > 1
  );
}

/** Desktop/mobile Safari (WebKit), excluding Chromium/Firefox/Edge/Opera UAs. */
export function isSafariBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return (
    /Safari\//.test(ua) &&
    !/Chrome\/|Chromium\/|CriOS\/|FxiOS\/|EdgiOS\/|Edg\/|OPR\/|Android/.test(ua)
  );
}

/**
 * Web Audio effects (EQ, reverb, normalization, wave analyzer) route the
 * <audio> element through createMediaElementSource. On Safari (macOS and iOS)
 * that graph is unreliable (silent analyser, broken effects), so there we play
 * through the plain element and only keep instrumental + playback speed.
 */
export const webAudioFxSupported: boolean =
  !isIosDevice() && !isSafariBrowser();
