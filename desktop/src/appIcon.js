/**
 * The icon the user chose (frontend/src/lib/appIcon.ts): the Dock's on macOS,
 * the window's and the tray's on Windows. Systems keep it only while the app
 * runs, so it is set again at every start.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";

const ICONS = new Set(["default", "mono", "mono-inverted", "studio"]);
const file = () => path.join(app.getPath("userData"), "icon.txt");
let current = "default";
let onChange = () => {};

export const iconPath = () => path.join(import.meta.dirname, "../icons", `${current}.png`);

function show(icon) {
  if (icon === current) return;
  current = icon;
  onChange(iconPath());
}

/** `listener` gets the path of every icon but the app's own at the start. */
export function restoreAppIcon(listener) {
  onChange = listener;
  try {
    const icon = readFileSync(file(), "utf8");
    if (ICONS.has(icon)) show(icon);
  } catch {
    // Never chosen.
  }
}

export function setAppIcon(icon) {
  if (!ICONS.has(icon) || icon === current) return;
  show(icon);
  try {
    writeFileSync(file(), icon);
  } catch {
    // The page sets it again once it has loaded.
  }
}
