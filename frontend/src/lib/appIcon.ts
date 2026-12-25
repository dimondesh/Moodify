/**
 * The chosen app icon: the tab's in a browser, the Dock's in the desktop app.
 * Imported in main.tsx, which applies it at the start.
 */
import { create } from "zustand";
import { isAppIcon, type AppIcon } from "@moodify/shared/lib/appIcon";
import { desktop } from "./desktopApp";

const STORAGE_KEY = "moodify-app-icon";

export const appIconUrl = (icon: AppIcon, type: "svg" | "png" = "svg") =>
  icon === "default" ? `/Moodify.${type}` : `/app-icons/${icon}.${type}`;

function apply(icon: AppIcon) {
  document
    .querySelector('link[rel="icon"]')
    ?.setAttribute("href", appIconUrl(icon));
  // What "Add to Home Screen" on iOS takes.
  document
    .querySelector('link[rel="apple-touch-icon"]')
    ?.setAttribute("href", appIconUrl(icon, "png"));
  desktop?.setIcon(icon);
}

function saved(): AppIcon {
  try {
    const icon = localStorage.getItem(STORAGE_KEY);
    return isAppIcon(icon) ? icon : "default";
  } catch {
    return "default";
  }
}

export const useAppIconStore = create<{ icon: AppIcon }>(() => ({ icon: saved() }));

export function setAppIcon(icon: AppIcon) {
  useAppIconStore.setState({ icon });
  apply(icon);
  try {
    localStorage.setItem(STORAGE_KEY, icon);
  } catch {
    // Until the page is closed then.
  }
}

apply(useAppIconStore.getState().icon);
