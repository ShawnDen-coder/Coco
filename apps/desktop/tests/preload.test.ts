import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { CocoDesktopBridge } from "../shared/desktop-api";

const ipc = Object.assign(new EventEmitter(), { send: vi.fn(), invoke: vi.fn() });
const postMessage = vi.fn();
const page = { location: { origin: "coco://app" }, postMessage, top: null as unknown };
let bridge: CocoDesktopBridge;

beforeAll(async () => {
  vi.stubGlobal("window", page);
  // The sandbox preload imports Electron via CommonJS, outside vi.mock's ESM graph.
  const require = createRequire(import.meta.url);
  const id = require.resolve("electron");
  const prior = require.cache[id];
  const contextBridge = {
    exposeInMainWorld(name: string, api: CocoDesktopBridge) {
      expect(name).toBe("cocoDesktop");
      bridge = api;
    },
  };
  require.cache[id] = { exports: { ipcRenderer: ipc, contextBridge } } as NodeModule;
  try {
    await import("../preload/index.cts");
  } finally {
    if (prior) require.cache[id] = prior;
    else delete require.cache[id];
  }
});
afterAll(() => {
  vi.unstubAllGlobals();
});

it("forwards only one runtime port to the top-level origin", () => {
  const port = {};
  const send = (ports: unknown[]) => ipc.emit("coco:runtime-port", { ports });
  send([port]);
  page.top = page;
  send([]);
  send([port, port]);
  expect(postMessage).not.toHaveBeenCalled();
  send([port]);
  expect(postMessage).toHaveBeenCalledExactlyOnceWith("coco:runtime-port", page.location.origin, [
    port,
  ]);
});
it("restricts commands and filters theme and window state values", () => {
  for (const key of ["ipcRenderer", "send", "invoke", "openExternal", "readFile"])
    expect(bridge).not.toHaveProperty(key);
  bridge.connectRuntime();
  // @ts-expect-error Renderer data cannot be trusted to conform to the type.
  bridge.setThemeOverlay("other");
  bridge.setThemeOverlay("dark");
  expect(ipc.send.mock.calls).toEqual([["coco:connect-runtime"], ["coco:theme-changed", "dark"]]);
  const change = vi.fn();
  const unsubscribe = bridge.onWindowMaximizedChange(change);
  ipc.emit("coco:window-maximized-changed", {}, "true");
  ipc.emit("coco:window-maximized-changed", {}, false);
  unsubscribe();
  ipc.emit("coco:window-maximized-changed", {}, true);
  expect(change).toHaveBeenCalledExactlyOnceWith(false);
});
it("removes only the registered plugin listener and never forwards raw IPC events", () => {
  const change = vi.fn();
  const removeFirst = bridge.onPluginsChanged(change);
  const removeSecond = bridge.onPluginsChanged(change);
  removeFirst();
  ipc.emit("coco:plugins-changed", {}, 42);
  removeSecond();
  expect(change.mock.calls).toEqual([[]]);
  expect(ipc.listenerCount("coco:plugins-changed")).toBe(0);
});
