import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { stripSecrets } from "@coco/runtime/environment";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  session,
  shell,
} from "electron";
import { isExternalHttpUrl } from "../shared/external-url.js";
import { resolveCocoDataDir } from "./profile-path.js";
import { registerDesktopProtocol } from "./protocol.js";
import { createRendererHangWatchdog } from "./renderer-hang-watchdog.js";
import { type DesktopRuntime, startRuntime } from "./runtime-manager.js";
import {
  clampZoomFactor,
  loadWindowState,
  type PersistedWindowState,
  resolveInitialWindowTheme,
  saveWindowState,
  validateBoundsOnDisplays,
  ZOOM_FACTOR_DEFAULT,
  ZOOM_FACTOR_STEP,
} from "./window-state.js";

const DESKTOP_ROOT = resolve(import.meta.dirname, "../..");
const RENDERER_DIR = join(DESKTOP_ROOT, "dist");
const PRELOAD_PATH = join(DESKTOP_ROOT, "dist-electron/preload/index.cjs");
const devPort = Number(process.env.COCO_DEV_PORT);
const dev = !app.isPackaged && Number.isInteger(devPort) && devPort > 0 && devPort <= 65535;
// Vite can replace optimized dependencies while Chromium still has immutable imports.
if (dev) app.commandLine.appendSwitch("disable-http-cache");
const startUrl = dev ? `http://127.0.0.1:${devPort}/` : "coco://app/index.html";
let runtime: DesktopRuntime | undefined;
let starting: Promise<DesktopRuntime> | undefined;
const apiKey = dev ? process.env.DEEPSEEK_API_KEY?.trim() : undefined;
stripSecrets(process.env);
if (!app.isPackaged && process.env.COCO_TEST_PROFILE) {
  app.setPath("userData", resolve(process.env.COCO_TEST_PROFILE));
}
const APP_USER_MODEL_ID = app.isPackaged ? "dev.coco.app" : "dev.coco.app.development";

function resolveAppIconPath(platform: NodeJS.Platform = process.platform): string | undefined {
  const iconFile = platform === "win32" ? "coco-icon.ico" : "coco-icon.png";
  const candidates = dev
    ? [join(DESKTOP_ROOT, "public", iconFile), join(RENDERER_DIR, iconFile)]
    : [join(RENDERER_DIR, iconFile)];
  return candidates.find((candidate) => existsSync(candidate));
}

const THEME_BG_COLORS = {
  dark: "#101010",
  light: "#ffffff",
} as const;

type ResolvedTheme = "light" | "dark";

let mainWindow: BrowserWindow | null = null;

let windowStateFilePath = "";
let persistedState: PersistedWindowState = {};
let saveBoundsTimer: ReturnType<typeof setTimeout> | undefined;
let quittingWithCleanup = false;
let shutdownCompleted = false;

function isFromMainWindow(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return Boolean(
    mainWindow &&
      event.sender === mainWindow.webContents &&
      frame &&
      frame === event.sender.mainFrame &&
      frame.url === startUrl,
  );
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

function createMainWindow(startUrl: string, iconPath?: string): BrowserWindow {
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

  if (process.platform === "win32") {
    // The taskbar menu uses the window's relaunch details, not its caption or small icon.
    win.setAppDetails({
      appId: APP_USER_MODEL_ID,
      appIconPath: iconPath,
      relaunchDisplayName: app.getName(),
      relaunchCommand: app.isPackaged
        ? `"${process.execPath}"`
        : `"${process.execPath}" "${DESKTOP_ROOT}"`,
    });
  }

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

  const applyZoomFactor = (nextRaw: number): void => {
    if (win.isDestroyed()) return;
    const next = clampZoomFactor(nextRaw);
    win.webContents.setZoomFactor(next);
    persistedState = { ...persistedState, zoomFactor: next };
    scheduleSaveWindowState();
  };

  win.webContents.on("did-finish-load", () => {
    if (win.isDestroyed()) return;
    void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
    win.webContents.setZoomFactor(
      clampZoomFactor(persistedState.zoomFactor ?? ZOOM_FACTOR_DEFAULT),
    );
  });

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const hasPrimaryMod = isMac ? input.meta : input.control;
    if (!hasPrimaryMod || input.alt) return;
    const isZoomIn =
      input.key === "+" ||
      input.key === "=" ||
      input.code === "NumpadAdd" ||
      input.code === "Equal";
    const isZoomOut =
      input.key === "-" ||
      input.key === "_" ||
      input.code === "NumpadSubtract" ||
      input.code === "Minus";
    const isZoomReset = input.key === "0" || input.code === "Digit0" || input.code === "Numpad0";
    if (!isZoomIn && !isZoomOut && !isZoomReset) return;
    event.preventDefault();
    const current = win.webContents.getZoomFactor();
    if (isZoomReset) {
      applyZoomFactor(ZOOM_FACTOR_DEFAULT);
    } else if (isZoomIn) {
      applyZoomFactor(current + ZOOM_FACTOR_STEP);
    } else {
      applyZoomFactor(current - ZOOM_FACTOR_STEP);
    }
  });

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
    if (targetUrl === startUrl) return;
    event.preventDefault();
    if (isExternalHttpUrl(targetUrl)) void shell.openExternal(targetUrl);
  });
  win.webContents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame) event.preventDefault();
  });
  const crashTimestamps: number[] = [];
  win.webContents.on("render-process-gone", () => {
    if (quittingWithCleanup || win.isDestroyed()) return;
    const now = Date.now();
    while (crashTimestamps.length > 0 && now - (crashTimestamps[0] ?? 0) > 30_000) {
      crashTimestamps.shift();
    }
    if (crashTimestamps.length >= 3) {
      dialog.showErrorBox(
        "Coco 界面异常退出",
        "渲染进程连续崩溃，已停止自动重载。请重启应用或查看日志。",
      );
      return;
    }
    crashTimestamps.push(now);
    void win.loadURL(startUrl);
  });
  void win.loadURL(startUrl);
  return win;
}

ipcMain.on("coco:theme-changed", (event, rawTheme: unknown) => {
  if (!isFromMainWindow(event)) return;
  if (rawTheme !== "light" && rawTheme !== "dark") return;
  persistedState = { ...persistedState, theme: rawTheme };
  scheduleSaveWindowState();
  mainWindow?.setBackgroundColor(THEME_BG_COLORS[rawTheme]);
});

ipcMain.on("coco:window-minimize", (event) => {
  if (!isFromMainWindow(event)) return;
  mainWindow?.minimize();
});

ipcMain.on("coco:window-toggle-maximize", (event) => {
  if (!isFromMainWindow(event) || !mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});

ipcMain.on("coco:window-close", (event) => {
  if (!isFromMainWindow(event)) return;
  mainWindow?.close();
});

ipcMain.handle("coco:window-is-maximized", (event) => {
  if (!isFromMainWindow(event)) return false;
  return Boolean(mainWindow?.isMaximized());
});

ipcMain.handle("coco:pick-directory", async (event) => {
  if (!isFromMainWindow(event) || !mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "选择插件文件夹",
    properties: ["openDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const dir = result.filePaths[0];
  if (!dir || !isFromMainWindow(event) || !runtime) return null;
  runtime.allowPlugin(dir);
  return dir;
});

ipcMain.on("coco:app-relaunch", (event) => {
  if (!isFromMainWindow(event)) return;
  app.relaunch();
  app.quit();
});

ipcMain.on("coco:connect-runtime", (event) => {
  if (isFromMainWindow(event)) runtime?.connect(event.sender);
});

function onRuntimeCrash() {
  if (quittingWithCleanup) return;
  const choice = dialog.showMessageBoxSync({
    type: "error",
    title: "Coco",
    message: "本地运行时已退出。未确认的操作不会自动重试。",
    buttons: ["重新启动", "退出"],
    cancelId: 1,
  });
  if (choice === 0) app.relaunch();
  app.quit();
}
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
    if (shutdownCompleted || !starting) return;
    event.preventDefault();
    if (quittingWithCleanup) return;
    quittingWithCleanup = true;
    void starting
      .then((instance) => instance.stop())
      .catch(() => {})
      .finally(() => {
        shutdownCompleted = true;
        app.quit();
      });
  });

  app.on("window-all-closed", () => {
    app.quit();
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

      const dataDir = resolveCocoDataDir({
        home: app.getPath("home"),
        userData: app.getPath("userData"),
        dataDir: process.env.DATA_DIR,
        testProfile: !app.isPackaged && Boolean(process.env.COCO_TEST_PROFILE),
      });
      let importFrom: string | undefined;
      if (process.argv.includes("--import-data")) {
        if (existsSync(dataDir)) throw new Error("目标数据目录已存在，不能覆盖或合并。");
        const choice = await dialog.showOpenDialog({
          title: "选择已关闭的 Coco 个人备份。只导入可信来源，插件和计划任务将在本机运行。",
          buttonLabel: "导入可信备份",
          properties: ["openDirectory"],
        });
        importFrom = choice.filePaths[0];
        if (!importFrom) {
          app.quit();
          return;
        }
      } else {
        mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      }
      const catalogDir = app.isPackaged
        ? join(process.resourcesPath, "plugins")
        : resolve(DESKTOP_ROOT, "../../packages");
      session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
        callback(false),
      );
      starting = startRuntime({
        dataDir,
        catalogDir,
        importFrom,
        apiKey,
        diagnosticOptions: { directory: join(app.getPath("userData"), "logs"), dev },
        onCrash: onRuntimeCrash,
        onPluginsChanged: dev
          ? () => mainWindow?.webContents.send("coco:plugins-changed")
          : undefined,
      });
      runtime = await starting;
      if (quittingWithCleanup) return;
      registerDesktopProtocol(RENDERER_DIR, runtime, dev ? new URL(startUrl).origin : undefined);
      mainWindow = createMainWindow(startUrl, appIconPath);
    })
    .catch((err: unknown) => {
      if (quittingWithCleanup) return;
      dialog.showErrorBox("Coco 启动失败", err instanceof Error ? err.message : String(err));
      app.quit();
    });
}
