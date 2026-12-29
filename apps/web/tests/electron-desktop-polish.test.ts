import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createRendererHangWatchdog } from "../electron/renderer-hang-watchdog.js";
import {
  loadWindowState,
  parseWindowState,
  resolveInitialWindowTheme,
  saveWindowState,
  validateBoundsOnDisplays,
} from "../electron/window-state.js";

describe("electron window-state", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses valid persisted window state and clamps minimum dimensions", () => {
    expect(
      parseWindowState({
        theme: "light",
        isMaximized: true,
        bounds: { x: 100.4, y: 200.6, width: 400, height: 300 },
      }),
    ).toEqual({
      theme: "light",
      isMaximized: true,
      bounds: { x: 100, y: 201, width: 920, height: 640 },
    });
  });

  it("falls back to system theme when no stored theme exists", () => {
    expect(resolveInitialWindowTheme("light", true)).toBe("light");
    expect(resolveInitialWindowTheme("dark", false)).toBe("dark");
    expect(resolveInitialWindowTheme(undefined, true)).toBe("dark");
    expect(resolveInitialWindowTheme(undefined, false)).toBe("light");
  });

  it("drops offscreen bounds when previous monitor is disconnected", () => {
    const displays = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    expect(
      validateBoundsOnDisplays({ x: 3000, y: 100, width: 1200, height: 800 }, displays),
    ).toEqual({ width: 1200, height: 800 });
    expect(
      validateBoundsOnDisplays({ x: 100, y: 100, width: 1200, height: 800 }, displays),
    ).toEqual({ x: 100, y: 100, width: 1200, height: 800 });
  });

  it("persists and reloads state atomically", () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-window-state-"));
    tempDirs.push(dir);
    const file = join(dir, "window-state.json");
    saveWindowState(file, {
      theme: "dark",
      bounds: { x: 40, y: 60, width: 1400, height: 900 },
      isMaximized: false,
    });
    expect(loadWindowState(file)).toEqual({
      theme: "dark",
      bounds: { x: 40, y: 60, width: 1400, height: 900 },
      isMaximized: false,
    });
  });
});

describe("electron renderer-hang-watchdog", () => {
  it("opens hang dialog after delay and executes reload on response 1", async () => {
    let scheduled: (() => void) | undefined;
    let reloaded = 0;
    let quit = 0;

    const watchdog = createRendererHangWatchdog({
      schedule: (cb) => {
        scheduled = cb;
        return () => {
          scheduled = undefined;
        };
      },
      showDialog: async () => 1,
      reload: () => {
        reloaded += 1;
      },
      quit: () => {
        quit += 1;
      },
    });

    watchdog.unresponsive();
    expect(scheduled).toBeDefined();
    scheduled?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(reloaded).toBe(1);
    expect(quit).toBe(0);
    watchdog.dispose();
  });

  it("cancels pending hang dialog when renderer becomes responsive", () => {
    let cancelled = false;
    let opened = 0;
    const watchdog = createRendererHangWatchdog({
      schedule: () => () => {
        cancelled = true;
      },
      showDialog: async () => {
        opened += 1;
        return 0;
      },
      reload: () => {},
      quit: () => {},
    });

    watchdog.unresponsive();
    watchdog.responsive();
    expect(cancelled).toBe(true);
    expect(opened).toBe(0);
    watchdog.dispose();
  });
});
