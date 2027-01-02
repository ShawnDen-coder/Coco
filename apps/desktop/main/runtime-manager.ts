import { dirname, join } from "node:path";
import { type Diagnostic, diagnosticErrorCode } from "@coco/runtime/diagnostics";
import { MessageChannelMain, shell, utilityProcess, type WebContents } from "electron";
import type { RuntimeCommand, RuntimeEvent } from "../shared/runtime-messages.js";
import { createCredentialStore, transformPluginCredential } from "./credentials.js";
import { isChatGPTAuthorization, isOpenRouterAuthorization } from "./provider-authorization.js";
import { createRuntimeDiagnostics, type DiagnosticOptions } from "./runtime-diagnostics.js";

export async function startRuntime(options: {
  dataDir: string;
  catalogDir: string;
  importFrom?: string;
  apiKey?: string;
  diagnosticOptions: DiagnosticOptions;
  onCrash: () => void;
  onPluginsChanged?: () => void;
}) {
  const record = createRuntimeDiagnostics(options.diagnosticOptions);
  let stage: NonNullable<Diagnostic["stage"]> = "credentials";
  const log = (event: Diagnostic["event"], fields: Omit<Diagnostic, "event"> = {}) =>
    record("main", { event, stage, ...fields });
  log("runtime.starting");
  const credentials = createCredentialStore(options.dataDir);
  let saved: Awaited<ReturnType<typeof credentials.load>>;
  let child: Electron.UtilityProcess;
  try {
    saved = await credentials.load();
    stage = "fork";
    child = utilityProcess.fork(join(import.meta.dirname, "../runtime/index.js"), [], {
      serviceName: "Coco Runtime",
      stdio: "ignore",
      cwd: options.importFrom ? dirname(options.dataDir) : options.dataDir,
    });
  } catch (err) {
    log("runtime.start_failed", { errorCode: diagnosticErrorCode(err) });
    throw err;
  }
  stage = "startup";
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
    log("runtime.exited", { expected: stage === "shutdown" && code === 0, exitCode: code });
    for (const settle of assets.values()) settle(null);
    exited.resolve();
    ready.reject(new Error(`本地运行时意外退出（${code}）`));
    if (running && !stopping) options.onCrash();
  });
  child.on("message", (message: RuntimeEvent) => {
    switch (message.type) {
      case "diagnostic":
        record("runtime", message.record);
        break;
      case "authorize":
        if (
          !stopping &&
          (isOpenRouterAuthorization(message.url) || isChatGPTAuthorization(message.url))
        )
          void shell.openExternal(message.url).catch(() => log("authorization.open_failed"));
        break;
      case "initializing":
        if (!stopping && !running) {
          stage = message.stage;
          log("runtime.initializing");
        }
        break;
      case "ready":
        ready.resolve();
        break;
      case "failed":
        log("runtime.start_failed", {
          errorCode: diagnosticErrorCode({ code: message.errorCode }),
        });
        ready.reject(new Error(message.message));
        break;
      case "plugins-changed":
        if (message.error) log("plugin.reload_failed");
        else if (!stopping) options.onPluginsChanged?.();
        break;
      case "asset":
        assets.get(message.id)?.(message.file);
        break;
      case "plugin-credential": {
        const reply = (value?: string) =>
          send({ type: "plugin-credential-result", id: message.id, value });
        void transformPluginCredential(message.action, message.value).then(reply, () => reply());
        break;
      }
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
    if (!dead) {
      stage = "shutdown";
      log("runtime.stop_requested");
      send({ type: "stop" });
    }
    const timer = setTimeout(() => {
      if (dead) return;
      log("runtime.stop_timeout", { errorCode: "ETIMEDOUT" });
      child.kill();
    }, 30000);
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
    () => {
      log("runtime.start_timeout", { errorCode: "ETIMEDOUT" });
      ready.reject(new Error("本地运行时启动超时"));
    },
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
    stage = "running";
    log("runtime.ready");
  } catch (err) {
    clearTimeout(timeout);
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
    allowExport(dir: string) {
      send({ type: "allow-export", dir });
    },
    connect(contents: WebContents) {
      if (dead || stopping) return;
      const { port1, port2 } = new MessageChannelMain();
      send({ type: "connect" }, [port1]);
      contents.postMessage("coco:runtime-port", null, [port2]);
      log("runtime.connected");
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
