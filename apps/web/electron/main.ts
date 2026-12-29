import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  shell,
} from "electron";
import { createRendererHangWatchdog } from "./renderer-hang-watchdog.js";
import { normalizeServerUrl, type ServerHandle, startOrConnectServer } from "./server-manager.js";
import {
  loadWindowState,
  type PersistedWindowState,
  resolveInitialWindowTheme,
  saveWindowState,
  validateBoundsOnDisplays,
} from "./window-state.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(__dirname, "..");
const SERVER_DIR = resolve(WEB_ROOT, "..", "server");
const WEB_DIST_DIR = join(WEB_ROOT, "dist");
const PRELOAD_PATH = join(__dirname, "preload.cjs");
const APP_USER_MODEL_ID = "dev.coco.app";

function resolveAppIconPath(platform: NodeJS.Platform = process.platform): string | undefined {
  const iconFile = platform === "win32" ? "coco-icon.ico" : "coco-icon.png";
  const candidates = [join(WEB_DIST_DIR, iconFile), join(WEB_ROOT, "public", iconFile)];
  return candidates.find((candidate) => existsSync(candidate));
}

const THEME_BG_COLORS = {
  dark: "#101010",
  light: "#ffffff",
} as const;

type ResolvedTheme = "light" | "dark";

function getAllowedOrigins(urls: string[]): Set<string> {
  const origins = new Set<string>();
  for (const raw of urls) {
    try {
      origins.add(new URL(raw).origin);
    } catch {
      // Ignore invalid entries.
    }
  }
  return origins;
}

function isExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

let mainWindow: BrowserWindow | null = null;
let serverHandle: ServerHandle | null = null;
let windowStateFilePath = "";
let persistedState: PersistedWindowState = {};
let saveBoundsTimer: ReturnType<typeof setTimeout> | undefined;
let quittingWithCleanup = false;
let shutdownCompleted = false;

function isFromMainWindow(sender: Electron.WebContents): boolean {
  return Boolean(mainWindow && sender === mainWindow.webContents);
}

function flushWindowState(): void {
  if (!windowStateFilePath) return;
  if (saveBoundsTimer) {
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = undefined;
  }
  saveWindowState(windowStateFilePath, persistedState);
}

function scheduleSaveWindowState(): void {
  if (!windowStateFilePath) return;
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = undefined;
    saveWindowState(windowStateFilePath, persistedState);
  }, 250);
  saveBoundsTimer.unref?.();
}

function captureWindowBounds(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  const isMaximized = win.isMaximized();
  persistedState = {
    ...persistedState,
    isMaximized,
    ...(isMaximized ? {} : { bounds: win.getBounds() }),
  };
  scheduleSaveWindowState();
}

function createMainWindow(
  startUrl: string,
  allowedOrigins: Set<string>,
  iconPath?: string,
): BrowserWindow {
  const initialTheme: ResolvedTheme = resolveInitialWindowTheme(
    persistedState.theme,
    nativeTheme.shouldUseDarkColors,
  );
  const displays = screen.getAllDisplays().map((d) => d.workArea);
  const bounds = validateBoundsOnDisplays(persistedState.bounds, displays);
  const isMac = process.platform === "darwin";

  const win = new BrowserWindow({
    ...(bounds.x !== undefined && bounds.y !== undefined ? { x: bounds.x, y: bounds.y } : {}),
    width: bounds.width,
    height: bounds.height,
    minWidth: 920,
    minHeight: 640,
    show: false,
    title: "Coco",
    ...(iconPath ? { icon: iconPath } : {}),
    backgroundColor: THEME_BG_COLORS[initialTheme],
    // Use hidden titlebar without titleBarOverlay on Windows/Linux so custom
    // caption controls match Coco's graphite hover palette while preserving native window corners.
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac ? { trafficLightPosition: { x: 16, y: 15 } } : {}),
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  const watchdog = createRendererHangWatchdog({
    showDialog: async () => {
      if (win.isDestroyed()) return 0;
      const res = await dialog.showMessageBox(win, {
        type: "warning",
        title: "Coco 暂时无响应",
        message: "界面渲染进程长时间未响应，是否重新加载？",
        buttons: ["继续等待", "重新加载", "退出"],
        defaultId: 1,
        cancelId: 0,
      });
      return res.response;
    },
    reload: () => {
      if (!win.isDestroyed()) win.webContents.reload();
    },
    quit: () => {
      app.quit();
    },
  });

  win.once("ready-to-show", () => {
    if (persistedState.isMaximized) {
      win.maximize();
    }
    win.show();
  });

  win.on("resize", () => captureWindowBounds(win));
  win.on("move", () => captureWindowBounds(win));
  win.on("maximize", () => {
    captureWindowBounds(win);
    if (!win.isDestroyed()) {
      win.webContents.send("coco:window-maximized-changed", true);
    }
  });
  win.on("unmaximize", () => {
    captureWindowBounds(win);
    if (!win.isDestroyed()) {
      win.webContents.send("coco:window-maximized-changed", false);
    }
  });

  win.on("unresponsive", () => watchdog.unresponsive());
  win.on("responsive", () => watchdog.responsive());
  win.webContents.on("did-start-navigation", () => watchdog.navigation());

  win.on("close", () => {
    captureWindowBounds(win);
    flushWindowState();
  });

  win.on("closed", () => {
    watchdog.dispose();
    mainWindow = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalHttpUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, targetUrl) => {
    try {
      const origin = new URL(targetUrl).origin;
      if (!allowedOrigins.has(origin)) {
        event.preventDefault();
        if (isExternalHttpUrl(targetUrl)) {
          void shell.openExternal(targetUrl);
        }
      }
    } catch {
      event.preventDefault();
    }
  });

  // Block untrusted sub-frame navigations (e.g. embedded HTML previews jumping to external sites).
  win.webContents.on("will-frame-navigate", (event) => {
    if (event.isMainFrame) return;
    try {
      const origin = new URL(event.url).origin;
      if (event.url.startsWith("about:") || allowedOrigins.has(origin)) return;
      event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });

  void win.loadURL(startUrl);
  return win;
}

ipcMain.on("coco:theme-changed", (event, rawTheme: unknown) => {
  if (!isFromMainWindow(event.sender)) return;
  if (rawTheme !== "light" && rawTheme !== "dark") return;
  persistedState = { ...persistedState, theme: rawTheme };
  scheduleSaveWindowState();
  mainWindow?.setBackgroundColor(THEME_BG_COLORS[rawTheme]);
});

ipcMain.on("coco:window-minimize", (event) => {
  if (!isFromMainWindow(event.sender)) return;
  mainWindow?.minimize();
});

ipcMain.on("coco:window-toggle-maximize", (event) => {
  if (!isFromMainWindow(event.sender) || !mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});

ipcMain.on("coco:window-close", (event) => {
  if (!isFromMainWindow(event.sender)) return;
  mainWindow?.close();
});

ipcMain.handle("coco:window-is-maximized", (event) => {
  if (!isFromMainWindow(event.sender)) return false;
  return Boolean(mainWindow?.isMaximized());
});

ipcMain.handle("coco:pick-directory", async (event) => {
  if (!isFromMainWindow(event.sender) || !mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "选择插件文件夹",
    properties: ["openDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0] ?? null;
});

ipcMain.on("coco:app-relaunch", (event) => {
  if (!isFromMainWindow(event.sender)) return;
  app.relaunch();
  app.quit();
});

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on("before-quit", (event) => {
    flushWindowState();
    if (shutdownCompleted || !serverHandle?.managed) return;
    event.preventDefault();
    if (quittingWithCleanup) return;
    quittingWithCleanup = true;
    void serverHandle
      .stop()
      .catch(() => {})
      .finally(() => {
        shutdownCompleted = true;
        app.quit();
      });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  void app
    .whenReady()
    .then(async () => {
      if (process.platform === "win32") {
        app.setAppUserModelId(APP_USER_MODEL_ID);
      }

      const rawIconPath = resolveAppIconPath();
      const loadedIcon = rawIconPath ? nativeImage.createFromPath(rawIconPath) : null;
      const appIconPath = loadedIcon && !loadedIcon.isEmpty() ? rawIconPath : undefined;
      if (process.platform === "darwin" && loadedIcon && !loadedIcon.isEmpty()) {
        app.dock?.setIcon(loadedIcon);
      }

      windowStateFilePath = join(app.getPath("userData"), "window-state.json");
      persistedState = loadWindowState(windowStateFilePath);

      const rendererUrl = process.env.COCO_RENDERER_URL?.trim()
        ? normalizeServerUrl(process.env.COCO_RENDERER_URL)
        : null;

      const handle = await startOrConnectServer({
        serverDir: SERVER_DIR,
        webDistDir: WEB_DIST_DIR,
        dataDir: process.env.DATA_DIR?.trim() || join(app.getPath("userData"), "data"),
        onLog: (stream, line) => {
          const prefix = "[coco-server]";
          if (stream === "stderr") console.error(prefix, line);
          else console.log(prefix, line);
        },
      });
      serverHandle = handle;

      const startUrl = rendererUrl ?? handle.url;
      const allowedOrigins = getAllowedOrigins(
        rendererUrl ? [rendererUrl, handle.url] : [handle.url],
      );

      mainWindow = createMainWindow(startUrl, allowedOrigins, appIconPath);

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          mainWindow = createMainWindow(startUrl, allowedOrigins, appIconPath);
        }
      });
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      dialog.showErrorBox("Coco 启动失败", message);
      shutdownCompleted = true;
      app.quit();
    });
}
