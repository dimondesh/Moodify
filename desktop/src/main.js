/**
 * Moodify for macOS and Windows: the web app in a window, with what a page can't
 * do: the app, Dock and tray menus, and sign-in with Google through the browser.
 * Now Playing and the media keys come from the page's media session.
 * The audio engine with AutoMix is the page's (frontend/src/audio), used only
 * here: it looks for the bridge of preload.cjs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, session, shell } from "electron";
import { iconPath, restoreAppIcon, setAppIcon } from "./appIcon.js";
import { GOOGLE_SCHEME, googleLogin, handleGoogleRedirect } from "./googleLogin.js";
import { menuKey, setAppMenu, setDockMenu } from "./menus.js";
import { strings } from "./strings.js";
import { createTray, setTrayIcon, setTrayMenu } from "./tray.js";
import { checkForUpdate, installUpdate, startUpdates, updateState } from "./updater.js";

const HERE = import.meta.dirname;
const isWindows = process.platform === "win32";
const APP_URL = process.env.MOODIFY_URL || "https://open.moodify-music.com";
const APP_ORIGIN = new URL(APP_URL).origin;
/** Connecting Discord goes through its page and comes back (/discord/callback). */
const VISITED_HOSTS = new Set(["discord.com"]);
const PERMISSIONS = new Set(["notifications", "clipboard-sanitized-write", "fullscreen", "persistent-storage"]);
const BACKGROUND = "#0f0f0f";
const RETRY_MS = 5000;
const WINDOW_CSS = ["window.css", isWindows ? "window.win.css" : "window.mac.css"]
  .map((file) => readFileSync(path.join(HERE, file), "utf8"))
  .join("\n");
/** The window's buttons: over the page's top bar, which is one pixel higher (its border). */
const TITLE_BAR = isWindows
  ? {
      titleBarStyle: "hidden",
      titleBarOverlay: { color: BACKGROUND, symbolColor: "#ffffff", height: 64 },
    }
  : { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 25 } };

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
  win.focus();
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
    if (win) writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {
    // Opens at the default size then.
  }
}

const openOutside = (url) => {
  if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
};

function createWindow() {
  const { maximized, ...bounds } = savedBounds() ?? {};
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    ...bounds,
    // Below it the page turns into its phone layout.
    minWidth: 1024,
    minHeight: 640,
    title: "Moodify",
    show: false,
    backgroundColor: BACKGROUND,
    ...TITLE_BAR,
    ...(isWindows ? { icon: iconPath() } : {}),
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

  win.once("ready-to-show", () => {
    // On macOS a zoomed window is an ordinary one, its bounds say it all.
    if (isWindows && maximized) win?.maximize();
    win?.show();
  });
  // The close button hides the window, the music goes on.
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
  if (isWindows) setTrayMenu(state, text(), command, showWindow, askForUpdate);
  else setDockMenu(state, text(), command);
}

function applyIcon(file) {
  if (!isWindows) return app.dock?.setIcon(file);
  win?.setIcon(file);
  setTrayIcon(file);
}

function openUrl(url) {
  if (handleGoogleRedirect(url)) showWindow();
}

/** Only the app's own page, never a page it visits. */
const fromApp = (event) =>
  event.sender === win?.webContents && event.senderFrame?.origin === APP_ORIGIN;

ipcMain.on("player:state", (event, next) => {
  if (!fromApp(event)) return;
  state = next;
  refresh();
});
ipcMain.on("app:icon", (event, icon) => fromApp(event) && setAppIcon(icon));
ipcMain.handle("update:get", (event) => (fromApp(event) ? updateState() : null));
ipcMain.on("update:install", (event) => fromApp(event) && void installUpdate(quitForUpdate));
ipcMain.handle("auth:google", (event) => {
  if (!fromApp(event)) throw new Error("not allowed");
  return googleLogin(state?.language);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    // Windows opens a URL of the app by starting it again with the URL.
    const url = argv.find((arg) => arg.startsWith(`${GOOGLE_SCHEME}:`));
    if (url) openUrl(url);
    else showWindow();
  });
  app.on("activate", showWindow);
  app.on("open-url", (event, url) => {
    event.preventDefault();
    openUrl(url);
  });
  app.on("before-quit", () => (quitting = true));
  app.on("window-all-closed", () => {});

  void app.whenReady().then(() => {
    nativeTheme.themeSource = "dark";
    session.defaultSession.setPermissionRequestHandler((_contents, permission, allow, details) => {
      allow(PERMISSIONS.has(permission) && new URL(details.requestingUrl).origin === APP_ORIGIN);
    });
    if (isWindows) {
      // The installer's shortcuts have the same id: one button on the taskbar.
      app.setAppUserModelId("com.moodify.desktop");
      // On macOS the bundle declares it (package.json, "protocols").
      if (app.isPackaged) app.setAsDefaultProtocolClient(GOOGLE_SCHEME);
    }
    restoreAppIcon(applyIcon);
    if (isWindows) createTray(iconPath(), showWindow);
    createWindow();
    refresh();
    startUpdates((update) => win?.webContents.send("update:state", update));
  });
}
