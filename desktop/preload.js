/* ============================================================
   SONORA — desktop/preload.js
   Ponte segura (contextIsolation) entre a UI e o processo Electron.
   ============================================================ */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sonora", {
  desktop: true,

  getDiscordConfig: () => ipcRenderer.invoke("get-discord-config"),
  setDiscordClientId: (id) => ipcRenderer.invoke("set-discord-client-id", id),
  sendPresence: (payload) => ipcRenderer.send("discord-presence", payload),

  applyWallpaper: () => ipcRenderer.invoke("wallpaper-apply"),
  restoreWallpaper: () => ipcRenderer.invoke("wallpaper-restore"),
  getWallpaperStatus: () => ipcRenderer.invoke("wallpaper-status"),

  getUpdateState: () => ipcRenderer.invoke("get-update-state"),
  setUpdateUrl: (url) => ipcRenderer.invoke("set-update-url", url),
  checkUpdates: (url) => ipcRenderer.invoke("check-updates", url),
  applyUpdate: (manifest) => ipcRenderer.invoke("apply-update", manifest),

  onDiscordStatus: (cb) => {
    ipcRenderer.on("discord-status", (_, status) => cb(status));
    return () => ipcRenderer.removeAllListeners("discord-status");
  },

  onUpdateStatus: (cb) => {
    ipcRenderer.on("update-status", (_, status) => cb(status));
    return () => ipcRenderer.removeAllListeners("update-status");
  },
});
