import { dirname, join } from "node:path";
import { MessageChannelMain, shell, utilityProcess, type WebContents } from "electron";
import type { RuntimeCommand, RuntimeEvent } from "../shared/runtime-messages.js";
import { createCredentialStore } from "./credentials.js";
import { isChatGPTAuthorization, isOpenRouterAuthorization } from "./provider-authorization.js";

export async function startRuntime(options: {
  dataDir: string;
  catalogDir: string;
  importFrom?: string;
  apiKey?: string;
  onCrash: () => void;
  onPluginsChanged?: () => void;
}) {
  const credentials = createCredentialStore(options.dataDir);
  const saved = await credentials.load();
  const child = utilityProcess.fork(join(import.meta.dirname, "../runtime/index.js"), [], {
    serviceName: "Coco Runtime",
    cwd: options.importFrom ? dirname(options.dataDir) : options.dataDir,
  });
  const ready = Promise.withResolvers<void>();
  const exited = Promise.withResolvers<void>();
  const assets = new Map<number, (file: string | null) => void>();
  let id = 0;
  let stopping: Promise<void> | undefined;
  let dead = false;
  let running = false;
  function send(message: RuntimeCommand, ports?: Electron.MessagePortMain[]) {
    if (!dead) child.postMessage(message, ports);
  }
  child.once("exit", (code) => {
    dead = true;
    for (const settle of assets.values()) settle(null);
    exited.resolve();
    ready.reject(new Error(`本地运行时意外退出（${code}）`));
    if (running && !stopping) options.onCrash();
  });
  child.on("message", (message: RuntimeEvent) => {
    switch (message.type) {
      case "authorize":
        if (
          !stopping &&
          (isOpenRouterAuthorization(message.url) || isChatGPTAuthorization(message.url))
        )
          void shell.openExternal(message.url).catch(() => console.warn("[coco] 无法打开授权页面"));
        break;
      case "ready":
        ready.resolve();
        break;
      case "failed":
        ready.reject(new Error(message.message));
        break;
      case "plugins-changed":
        if (message.error) console.warn("[coco] Plugin reload failed:", message.error);
        else if (!stopping) options.onPluginsChanged?.();
        break;
      case "asset":
        assets.get(message.id)?.(message.file);
        break;
      case "save": {
        const reply = (ok: boolean) => send({ type: "saved", id: message.id, ok });
        void credentials.save(message.providerId, message.key, message.connectionId).then(
          () => reply(true),
          () => reply(false),
        );
        break;
      }
    }
  });
  async function shutdown() {
    send({ type: "stop" });
    const timer = setTimeout(() => child.kill(), 30000);
    try {
      await exited.promise;
      await credentials.flush();
    } finally {
      clearTimeout(timer);
    }
  }
  function stop() {
    stopping ??= shutdown();
    return stopping;
  }
  const timeout = setTimeout(
    () => ready.reject(new Error("本地运行时启动超时")),
    options.importFrom ? 600000 : 30000,
  );
  try {
    send({
      type: "start",
      apiKey: options.apiKey,
      credentials: saved,
      importFrom: options.importFrom,
      dataDir: options.dataDir,
      catalogDir: options.catalogDir,
      watchPlugins: Boolean(options.onPluginsChanged),
    });
    await ready.promise;
    running = true;
  } catch (err) {
    await stop();
    throw err;
  } finally {
    clearTimeout(timeout);
  }
  return {
    stop,
    allowPlugin(dir: string) {
      send({ type: "allow-plugin", dir });
    },
    connect(contents: WebContents) {
      if (dead || stopping) return;
      const { port1, port2 } = new MessageChannelMain();
      send({ type: "connect" }, [port1]);
      contents.postMessage("coco:runtime-port", null, [port2]);
    },
    asset(name: string, checksum: string, path: string) {
      if (dead || stopping) return Promise.resolve(null);
      const requestId = ++id;
      return new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => assets.get(requestId)?.(null), 10000);
        assets.set(requestId, (file) => {
          clearTimeout(timer);
          assets.delete(requestId);
          resolve(file);
        });
        send({ type: "asset", id: requestId, name, checksum, path });
      });
    },
  };
}
export type DesktopRuntime = Awaited<ReturnType<typeof startRuntime>>;
