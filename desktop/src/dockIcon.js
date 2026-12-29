/**
 * The Dock icon the user chose (frontend/src/lib/appIcon.ts). app.dock.setIcon
 * lasts only while the app runs, so the icon is also written onto Moodify.app
 * itself, as Finder's "Get Info" does. An update replaces the bundle, so it is
 * written again at every start. Windows has one icon, and the setting is hidden
 * there.
 */
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";

const ICONS = new Set(["default", "mono", "mono-inverted", "studio"]);
const file = () => path.join(app.getPath("userData"), "icon.txt");
const image = (icon) => path.join(import.meta.dirname, "../icons", `${icon}.png`);
let current = "default";
let written = Promise.resolve();

// Electron has no API for it. No image takes the bundle back to its own icon.
const KEEP = `
ObjC.import("AppKit");
function run([bundle, file]) {
  const image = file ? $.NSImage.alloc.initWithContentsOfFile(file) : $();
  return $.NSWorkspace.sharedWorkspace.setIconForFileOptions(image, bundle, 0);
}`;

function keep(icon) {
  // In development the bundle is Electron's own, in node_modules.
  if (!app.isPackaged) return;
  const bundle = path.resolve(process.execPath, "../../..");
  const args = ["-l", "JavaScript", "-e", KEEP, bundle];
  // osascript can't look inside app.asar (package.json, "asarUnpack").
  if (icon !== "default") args.push(image(icon).replace("app.asar", "app.asar.unpacked"));
  // One after another: the last choice has to be the one that stays.
  written = written.then(
    () =>
      new Promise((done) =>
        execFile("/usr/bin/osascript", args, (error, stdout) => {
          // A folder the user can't write to: the icon lasts while the app runs.
          if (error || stdout.trim() !== "true") console.warn("app icon:", error?.message ?? "not kept");
          done();
        }),
      ),
  );
}

function show(icon) {
  if (icon === current) return;
  current = icon;
  app.dock?.setIcon(image(icon));
  keep(icon);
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
