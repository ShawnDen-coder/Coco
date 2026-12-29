import electron = require("electron");

type DesktopResolvedTheme = "light" | "dark";

interface CocoDesktopBridge {
  readonly isDesktop: true;
  readonly platform: NodeJS.Platform;
  setThemeOverlay: (theme: DesktopResolvedTheme) => void;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => void;
  closeWindow: () => void;
  isWindowMaximized: () => Promise<boolean>;
  onWindowMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
  pickDirectory: () => Promise<string | null>;
  relaunchApp: () => void;
}

const bridge: CocoDesktopBridge = {
  isDesktop: true,
  platform: process.platform,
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
  relaunchApp: () => {
    electron.ipcRenderer.send("coco:app-relaunch");
  },
};

electron.contextBridge.exposeInMainWorld("cocoDesktop", bridge);
