// The page's bridge: frontend/src/lib/desktopApp.ts has its types.
const { contextBridge, ipcRenderer } = require("electron");

const origin = process.argv.find((a) => a.startsWith("--moodify-origin="))?.split("=")[1];

// Not for the pages it visits on the way (Discord's sign-in).
if (window.location.origin === origin) {
  contextBridge.exposeInMainWorld("moodifyDesktop", {
    platform: process.platform,
    publish: (state) => ipcRenderer.send("player:state", state),
    onCommand: (listener) => {
      const handle = (_event, command) => listener(command);
      ipcRenderer.on("player:command", handle);
      return () => ipcRenderer.off("player:command", handle);
    },
    setIcon: (icon) => ipcRenderer.send("app:icon", icon),
    onUpdate: (listener) => {
      const handle = (_event, update) => listener(update);
      ipcRenderer.on("update:state", handle);
      void ipcRenderer.invoke("update:get").then(listener);
      return () => ipcRenderer.off("update:state", handle);
    },
    installUpdate: () => ipcRenderer.send("update:install"),
    googleLogin: () => ipcRenderer.invoke("auth:google"),
  });
}
