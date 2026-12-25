// The page's bridge: frontend/src/lib/desktopApp.ts has its types.
const { contextBridge, ipcRenderer } = require("electron");

const origin = process.argv.find((a) => a.startsWith("--moodify-origin="))?.split("=")[1];

// Not for the pages it visits on the way (Discord's sign-in).
if (window.location.origin === origin) {
  contextBridge.exposeInMainWorld("moodifyDesktop", {
    publish: (state) => ipcRenderer.send("player:state", state),
    onCommand: (listener) => {
      const handle = (_event, command) => listener(command);
      ipcRenderer.on("player:command", handle);
      return () => ipcRenderer.off("player:command", handle);
    },
    setIcon: (icon) => ipcRenderer.send("app:icon", icon),
    googleLogin: () => ipcRenderer.invoke("auth:google"),
  });
}
