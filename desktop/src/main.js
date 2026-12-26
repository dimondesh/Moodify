/**
 * Moodify for macOS: the web app in a window, with what a page can't do: the
 * app and Dock menus, and sign-in with Google through the browser. Now Playing
 * and the media keys come from the page's media session.
 * The audio engine with AutoMix is the page's (frontend/src/audio), used only
 * here: it looks for the bridge of preload.cjs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, session, shell } from "electron";
import { restoreDockIcon, setDockIcon } from "./dockIcon.js";
import { googleLogin, handleGoogleRedirect } from "./googleLogin.js";
import { menuKey, setAppMenu, setDockMenu } from "./menus.js";
import { strings } from "./strings.js";
import { checkForUpdate, installUpdate, startUpdates, updateState } from "./updater.js";

const HERE = import.meta.dirname;
const APP_URL = process.env.MOODIFY_URL || "https://open.moodify-music.com";
const APP_ORIGIN = new URL(APP_URL).origin;
/** Connecting Discord goes through its page and comes back (/discord/callback). */
const VISITED_HOSTS = new Set(["discord.com"]);
const PERMISSIONS = new Set(["notifications", "clipboard-sanitized-write", "fullscreen", "persistent-storage"]);
const BACKGROUND = "#0f0f0f";
const RETRY_MS = 5000;
const WINDOW_CSS = readFileSync(path.join(HERE, "window.css"), "utf8");

let win = null;
let state = null;
let shownMenus = null;
let quitting = false;

const text = () => strings(state?.language);
const command = (value) => win?.webContents.send("player:command", value);

function showWindow() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  app.focus({ steal: true });
}

// --- The window's place is kept between runs ---
const boundsFile = () => path.join(app.getPath("userData"), "window.json");

function savedBounds() {
  try {
    const bounds = JSON.parse(readFileSync(boundsFile(), "utf8"));
    const { workArea: area } = screen.getDisplayMatching(bounds);
    const visible =
      bounds.x < area.x + area.width - 100 &&
      bounds.x + bounds.width > area.x + 100 &&
      bounds.y >= area.y - 10 &&
      bounds.y < area.y + area.height - 100;
    return visible ? bounds : null;
  } catch {
    return null;
  }
}

function saveBounds() {
  try {
    if (win) writeFileSync(boundsFile(), JSON.stringify(win.getNormalBounds()));
  } catch {
    // Opens at the default size then.
  }
}

const openOutside = (url) => {
  if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
};

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    ...savedBounds(),
    // Below it the page turns into its phone layout.
    minWidth: 1024,
    minHeight: 640,
    title: "Moodify",
    show: false,
    backgroundColor: BACKGROUND,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 25 },
    webPreferences: {
      preload: path.join(HERE, "preload.cjs"),
      additionalArguments: [`--moodify-origin=${APP_ORIGIN}`],
      sandbox: true,
      contextIsolation: true,
      // Hidden or covered, it plays on: transitions run on timers.
      backgroundThrottling: false,
      // Play from another device or a menu comes without a click here.
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  const { webContents } = win;

  win.once("ready-to-show", () => win?.show());
  // The red button hides the window, the music goes on.
  win.on("close", (event) => {
    saveBounds();
    if (quitting) return;
    event.preventDefault();
    if (win.isFullScreen()) {
      win.once("leave-full-screen", () => win?.hide());
      win.setFullScreen(false);
    } else {
      win.hide();
    }
  });
  win.on("closed", () => (win = null));

  webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  webContents.on("will-navigate", (event) => {
    const { origin, hostname, protocol } = new URL(event.url);
    if (origin === APP_ORIGIN || (protocol === "https:" && VISITED_HOSTS.has(hostname))) return;
    event.preventDefault();
    openOutside(event.url);
  });

  webContents.on("dom-ready", () => {
    if (webContents.getURL().startsWith(`${APP_ORIGIN}/`)) void webContents.insertCSS(WINDOW_CSS);
  });

  let retry = null;
  webContents.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
    // -3: replaced by another navigation.
    if (!isMainFrame || code === -3 || !url.startsWith(APP_ORIGIN)) return;
    const { unreachable, unreachableHint } = text();
    void win?.loadFile(path.join(HERE, "unreachable.html"), {
      query: { title: unreachable, hint: unreachableHint },
    });
    clearTimeout(retry);
    retry = setTimeout(() => void win?.loadURL(APP_URL).catch(() => {}), RETRY_MS);
  });
  webContents.on("render-process-gone", (_event, { reason }) => {
    if (reason !== "clean-exit") webContents.reload();
  });

  void win.loadURL(APP_URL).catch(() => {});
}

const quitForUpdate = () => {
  // Hiding is what closing the window does otherwise.
  quitting = true;
  saveBounds();
  app.quit();
};

/** "Check for Updates…" in the app menu: always answers. */
async function askForUpdate() {
  const { upToDate, updateFound, updateNow, later, checkFailed, checkFailedHint } = text();
  const version = app.getVersion();
  let found;
  try {
    found = await checkForUpdate();
  } catch {
    return void dialog.showMessageBox({ message: checkFailed, detail: checkFailedHint });
  }
  if (!found) return void dialog.showMessageBox({ message: upToDate, detail: `Moodify ${version}` });
  const { response } = await dialog.showMessageBox({
    message: updateFound,
    detail: `Moodify ${version} → ${updateState().version}`,
    buttons: [updateNow, later],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  showWindow();
  void installUpdate(quitForUpdate);
}

function refresh() {
  const key = menuKey(state);
  if (key === shownMenus) return;
  shownMenus = key;
  setAppMenu(state, text(), command, showWindow, askForUpdate);
  setDockMenu(state, text(), command);
}

/** Only the app's own page, never a page it visits. */
const fromApp = (event) =>
  event.sender === win?.webContents && event.senderFrame?.origin === APP_ORIGIN;

ipcMain.on("player:state", (event, next) => {
  if (!fromApp(event)) return;
  state = next;
  refresh();
});
ipcMain.on("app:icon", (event, icon) => fromApp(event) && setDockIcon(icon));
ipcMain.handle("update:get", (event) => (fromApp(event) ? updateState() : null));
ipcMain.on("update:install", (event) => fromApp(event) && void installUpdate(quitForUpdate));
ipcMain.handle("auth:google", (event) => {
  if (!fromApp(event)) throw new Error("not allowed");
  return googleLogin(state?.language);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.on("activate", showWindow);
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (handleGoogleRedirect(url)) showWindow();
  });
  app.on("before-quit", () => (quitting = true));
  app.on("window-all-closed", () => {});

  void app.whenReady().then(() => {
    nativeTheme.themeSource = "dark";
    session.defaultSession.setPermissionRequestHandler((_contents, permission, allow, details) => {
      allow(PERMISSIONS.has(permission) && new URL(details.requestingUrl).origin === APP_ORIGIN);
    });
    restoreDockIcon();
    createWindow();
    refresh();
    startUpdates((update) => win?.webContents.send("update:state", update));
  });
}
