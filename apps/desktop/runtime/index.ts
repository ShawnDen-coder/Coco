import {
  appRouter,
  type CocoRuntime,
  createCocoRuntime,
  diagnosticErrorCode,
  GatewayConnectionConfigSchema,
  importPersonalProfile,
  isGatewayProviderId,
  loadAndStripEnv,
  setDiagnosticSink,
} from "@coco/runtime";
import { RPCHandler } from "@orpc/server/message-port";
import type { RuntimeCommand, RuntimeEvent } from "../shared/runtime-messages.js";

const parent = process.parentPort;
const send = (event: RuntimeEvent) => parent.postMessage(event);
setDiagnosticSink((record) => send({ type: "diagnostic", record }));
const pendingSaves = new Map<number, (ok: boolean) => void>();
const pendingCredentials = new Map<number, (value?: string) => void>();
let nextId = 0;
let runtime: CocoRuntime | undefined;
let connection: Electron.MessagePortMain | undefined;
let startup: Promise<void> | undefined;
let stopping = false;
let selectedPluginDir: string | undefined;
let selectedExportDir: string | undefined;
function consumePluginSelection(dir: string) {
  if (dir !== selectedPluginDir) return false;
  selectedPluginDir = undefined;
  return true;
}
function consumeExportSelection(dir: string) {
  if (dir !== selectedExportDir) return false;
  selectedExportDir = undefined;
  return true;
}
function saveKey(provider: string, key: string | null, connectionId: string) {
  if (stopping && provider !== "chatgpt") throw new Error("无法保存凭证");
  const id = ++nextId;
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => pendingSaves.get(id)?.(false), 30000);
    pendingSaves.set(id, (ok) => {
      clearTimeout(timer);
      pendingSaves.delete(id);
      if (ok) resolve();
      else reject(new Error("无法使用系统安全存储，请检查系统密钥环。"));
    });
    send({ type: "save", id, providerId: provider, key, connectionId });
  });
}
async function start(command: Extract<RuntimeCommand, { type: "start" }>) {
  if (command.importFrom) {
    send({ type: "initializing", stage: "import" });
    await importPersonalProfile(command.importFrom, command.dataDir);
  }
  send({ type: "initializing", stage: "configure" });
  const config = loadAndStripEnv({
    // Distribution policy, not permissions granted by a plugin manifest. Empty overrides deny all.
    COCO_PLUGIN_ALLOWED_COMMANDS: "shotgrid",
    COCO_PLUGIN_ALLOWED_URLS: "https://api.open-meteo.com/,https://geocoding-api.open-meteo.com/",
    ...process.env,
    DATA_DIR: command.dataDir,
    COCO_PLUGIN_CATALOG_DIR: command.catalogDir,
    DEEPSEEK_API_KEY: command.apiKey,
  });
  const connectionIds = new Map<string, string>();
  const gatewayConnections = [];
  for (const { providerId, key, connectionId } of command.credentials) {
    if (providerId === "chatgpt") {
      config.chatGPTProfile = key;
      continue;
    }
    if (isGatewayProviderId(providerId)) {
      try {
        const parsed = GatewayConnectionConfigSchema.safeParse(JSON.parse(key));
        if (parsed.success && parsed.data.providerId === providerId) {
          gatewayConnections.push({ ...parsed.data, connectionId });
        }
      } catch {
        // Ignore corrupted gateway entries so the desktop can still boot.
      }
      continue;
    }
    config.providerApiKeys.set(providerId, key);
    connectionIds.set(providerId, connectionId);
  }
  config.gatewayConnections = gatewayConnections;
  config.pluginCipher = (action, value) => {
    if (stopping) throw Error("运行时正在关闭");
    const id = ++nextId;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => pendingCredentials.get(id)?.(), 30000);
      pendingCredentials.set(id, (result) => {
        clearTimeout(timer);
        pendingCredentials.delete(id);
        if (result) resolve(result);
        else reject(Error("系统安全存储不可用"));
      });
      send({ type: "plugin-credential", id, action, value });
    });
  };
  config.providerConnectionIds = connectionIds;
  config.openAuthorizationUrl = (url) => send({ type: "authorize", url });
  if (command.watchPlugins) {
    config.onDevelopmentPluginsChanged = (error) => send({ type: "plugins-changed", error });
  }
  send({ type: "initializing", stage: "create" });
  runtime = await createCocoRuntime(config, saveKey);
  if (stopping) return;
  runtime.start();
  send({ type: "ready" });
}
async function stop() {
  if (stopping) return;
  stopping = true;
  connection?.close();
  for (const cancel of pendingCredentials.values()) cancel();
  // In-flight OAuth rotations still need the main process to confirm persistence.
  await startup?.catch(() => {});
  await runtime?.stop();
  process.exit(0);
}
const handler = new RPCHandler(appRouter);
parent.on("message", ({ data, ports }) => {
  const command: RuntimeCommand = data;
  switch (command.type) {
    case "start":
      startup ??= start(command).catch(async (err) => {
        send({
          type: "failed",
          errorCode: diagnosticErrorCode(err),
          message: err instanceof Error ? err.message : "运行时启动失败",
        });
      });
      break;
    case "allow-plugin":
      selectedPluginDir = command.dir;
      break;
    case "allow-export":
      selectedExportDir = command.dir;
      break;
    case "connect": {
      const port = ports[0];
      if (!runtime || !port || stopping) return;
      connection?.close();
      connection = port;
      selectedPluginDir = undefined;
      selectedExportDir = undefined;
      handler.upgrade(port, {
        context: { ...runtime.services, consumePluginSelection, consumeExportSelection },
      });
      port.start();
      break;
    }
    case "plugin-credential-result":
      pendingCredentials.get(command.id)?.(command.value);
      break;
    case "saved":
      pendingSaves.get(command.id)?.(command.ok);
      break;
    case "asset": {
      const asset = runtime?.services.pluginManager.resolvePluginAsset(
        command.name,
        command.path,
        command.checksum,
      );
      send({ type: "asset", id: command.id, file: asset?.absPath ?? null });
      break;
    }
    case "stop":
      void stop();
      break;
  }
});
