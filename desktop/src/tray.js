/** Windows: the icon by the clock. The app lives there while its window is closed. */
import path from "node:path";
import { app, Menu, nativeImage, Tray } from "electron";
import { playbackItems, songItem } from "./menus.js";

const ICON = path.join(import.meta.dirname, "../icons/windows.png");
const SIZE = 16;
const SCALES = [1, 1.25, 1.5, 2, 3];
/** Longer ones Windows cuts or refuses. */
const MAX_TOOLTIP = 120;

// Without a reference it is collected, and the icon disappears.
let tray = null;

/** Drawn for every display scale: Windows shrinks a big one badly. */
function trayImage() {
  const source = nativeImage.createFromPath(ICON);
  const image = nativeImage.createEmpty();
  for (const scaleFactor of SCALES) {
    const width = SIZE * scaleFactor;
    const buffer = source.resize({ width, height: width, quality: "best" }).toPNG();
    image.addRepresentation({ scaleFactor, buffer });
  }
  return image;
}

export function createTray(showWindow) {
  tray = new Tray(trayImage());
  tray.on("click", showWindow);
}

export function setTrayMenu(state, text, command, showWindow, askForUpdate) {
  if (!tray) return;
  const song = songItem(state, text);
  tray.setToolTip(state?.song ? song.label.slice(0, MAX_TOOLTIP) : "Moodify");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      song,
      { type: "separator" },
      ...playbackItems(state, text, command),
      { type: "separator" },
      { label: text.open, click: showWindow },
      { label: text.checkForUpdates, click: () => void askForUpdate() },
      { label: text.quit, click: () => app.quit() },
    ]),
  );
}
