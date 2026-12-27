/**
 * The Dock icon the user chose (frontend/src/lib/appIcon.ts). macOS keeps it
 * only while the app runs, so it is set again at every start. Windows has one
 * icon, and the setting is hidden there.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";

const ICONS = new Set(["default", "mono", "mono-inverted", "studio"]);
const file = () => path.join(app.getPath("userData"), "icon.txt");
let current = "default";

function show(icon) {
  if (icon === current) return;
  current = icon;
  app.dock?.setIcon(path.join(import.meta.dirname, "../icons", `${icon}.png`));
}

export function restoreDockIcon() {
  try {
    const icon = readFileSync(file(), "utf8");
    if (ICONS.has(icon)) show(icon);
  } catch {
    // Never chosen.
  }
}

export function setDockIcon(icon) {
  if (!ICONS.has(icon) || icon === current) return;
  show(icon);
  try {
    writeFileSync(file(), icon);
  } catch {
    // The page sets it again once it has loaded.
  }
}
