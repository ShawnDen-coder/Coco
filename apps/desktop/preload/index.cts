import electron = require("electron");

import type { CocoDesktopBridge } from "../shared/desktop-api.js";

electron.ipcRenderer.on("coco:runtime-port", (event) => {
  if (window === window.top && event.ports.length === 1)
    window.postMessage("coco:runtime-port", window.location.origin, event.ports);
});
const bridge: CocoDesktopBridge = {
  platform: process.platform,
  connectRuntime: () => electron.ipcRenderer.send("coco:connect-runtime"),
  onPluginsChanged: (listener) => {
    const handler = () => listener();
    electron.ipcRenderer.on("coco:plugins-changed", handler);
    return () => {
      electron.ipcRenderer.removeListener("coco:plugins-changed", handler);
    };
  },
  setThemeOverlay: (theme) => {
    if (theme === "light" || theme === "dark") {
      electron.ipcRenderer.send("coco:theme-changed", theme);
    }
  },
  minimizeWindow: () => {
    electron.ipcRenderer.send("coco:window-minimize");
  },
  toggleMaximizeWindow: () => {
    electron.ipcRenderer.send("coco:window-toggle-maximize");
  },
  closeWindow: () => {
    electron.ipcRenderer.send("coco:window-close");
  },
  isWindowMaximized: () => electron.ipcRenderer.invoke("coco:window-is-maximized"),
  onWindowMaximizedChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, maximized: unknown) => {
      if (typeof maximized === "boolean") listener(maximized);
    };
    electron.ipcRenderer.on("coco:window-maximized-changed", handler);
    return () => {
      electron.ipcRenderer.removeListener("coco:window-maximized-changed", handler);
    };
  },
  pickDirectory: () => electron.ipcRenderer.invoke("coco:pick-directory"),
  pickExportDirectory: () => electron.ipcRenderer.invoke("coco:pick-export-directory"),
  getVaultInfo: () => electron.ipcRenderer.invoke("coco:vault-info"),
  openVaultInExplorer: () => electron.ipcRenderer.invoke("coco:vault-open-explorer"),
  switchVault: (mode) => electron.ipcRenderer.invoke("coco:vault-switch", mode),
  selectRecentVault: (path) => electron.ipcRenderer.invoke("coco:vault-select-recent", path),
  relaunchApp: () => {
    electron.ipcRenderer.send("coco:app-relaunch");
  },
};

electron.contextBridge.exposeInMainWorld("cocoDesktop", bridge);
