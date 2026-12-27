import { isDesktopApp } from "@/lib/desktopApp";

/**
 * The downloads of the apps on the landing page. Null in the desktop app, which
 * is one of them.
 */
export function downloadAppUrl(language: string | undefined): string | null {
  if (isDesktopApp) return null;
  // The landing page has no prefix for English.
  const prefix = language === "ru" || language === "uk" ? `${language}/` : "";
  return `https://moodify-music.com/${prefix}#download`;
}
