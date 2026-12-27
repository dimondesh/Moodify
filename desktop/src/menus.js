/** The app menu and the Dock menu. Windows shows neither: there the app menu is only its shortcuts. */
import { app, Menu } from "electron";

export const playbackItems = (state, text, command, keys = false) => {
  const enabled = Boolean(state?.song);
  const accelerator = (value) => (keys ? { accelerator: value } : {});
  return [
    {
      label: state?.isPlaying ? text.pause : text.play,
      enabled,
      click: () => command({ type: "toggle" }),
    },
    { label: text.next, enabled, ...accelerator("Alt+CmdOrCtrl+Right"), click: () => command({ type: "next" }) },
    { label: text.previous, enabled, ...accelerator("Alt+CmdOrCtrl+Left"), click: () => command({ type: "previous" }) },
    { type: "separator" },
    {
      label: state?.liked ? text.unlike : text.like,
      enabled: enabled && state.canLike,
      ...accelerator("CmdOrCtrl+L"),
      click: () => command({ type: "like" }),
    },
  ];
};

/** What the menus depend on. */
export const menuKey = (state) =>
  JSON.stringify([state?.song, state?.isPlaying, state?.liked, state?.canLike, state?.language]);

const MAC_ITEMS = [
  { type: "separator" },
  { role: "services" },
  { type: "separator" },
  { role: "hide" },
  { role: "hideOthers" },
  { role: "unhide" },
];

export function setAppMenu(state, text, command, showWindow, askForUpdate) {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about" },
          { label: text.checkForUpdates, click: () => void askForUpdate() },
          { type: "separator" },
          {
            label: text.settings,
            accelerator: "CmdOrCtrl+,",
            click: () => {
              showWindow();
              command({ type: "navigate", path: "/settings" });
            },
          },
          ...(process.platform === "darwin" ? MAC_ITEMS : []),
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      { label: text.playback, submenu: playbackItems(state, text, command, true) },
      {
        role: "viewMenu",
        submenu: [
          { role: "reload" },
          ...(app.isPackaged ? [] : [{ role: "toggleDevTools" }]),
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
}

export const songItem = (state, text) => ({
  label: state?.song ? `${state.song.title} — ${state.song.artists}` : text.nothing,
  enabled: false,
});

export function setDockMenu(state, text, command) {
  app.dock?.setMenu(
    Menu.buildFromTemplate([
      songItem(state, text),
      { type: "separator" },
      ...playbackItems(state, text, command),
    ]),
  );
}
