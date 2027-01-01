import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ApiProviderId,
  apiProviderIds,
  isApiProvider,
  isGatewayProviderId,
} from "@coco/runtime/environment";
import { safeStorage } from "electron";

async function requireEncryption() {
  if (
    !(await safeStorage.isAsyncEncryptionAvailable()) ||
    (process.platform === "linux" &&
      ["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend()))
  )
    throw new Error("系统安全存储不可用，请先解锁系统密钥环。");
}
// Domain separation: neither provider files nor arbitrary safeStorage blobs can be opened here.
const pluginPrefix = "coco:plugin-connection:v1:";
export async function transformPluginCredential(action: "seal" | "open", value: string) {
  if (!value || value.length > 131072) throw Error("连接数据无效");
  await requireEncryption();
  if (action === "seal")
    return (await safeStorage.encryptStringAsync(pluginPrefix + value)).toString("base64");
  if (action !== "open") throw Error("不支持的操作");
  const { result } = await safeStorage.decryptStringAsync(Buffer.from(value, "base64"));
  if (!result.startsWith(pluginPrefix)) throw Error("连接数据无效");
  return result.slice(pluginPrefix.length);
}

export function createCredentialStore(dataDir: string) {
  const dir = join(dataDir, "secrets");
  type StoredProvider = ApiProviderId | "chatgpt" | `gw-${string}`;
  const isAllowedProvider = (providerId: string): providerId is StoredProvider =>
    providerId === "chatgpt" || isApiProvider(providerId) || isGatewayProviderId(providerId);
  const pathFor = (providerId: StoredProvider) => join(dir, `${providerId}.enc`);
  let tail = Promise.resolve();
  async function save(providerId: string, key: string | null, connectionId: string) {
    if (!isAllowedProvider(providerId)) throw new Error("不支持该 Provider。");
    const path = pathFor(providerId);
    if (key === null) {
      await rm(path, { force: true });
      return;
    }
    await requireEncryption();
    const encrypted = await safeStorage.encryptStringAsync(
      JSON.stringify({ providerId, key, connectionId }),
    );
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temp = `${path}.tmp`;
    await writeFile(temp, encrypted, { mode: 0o600 });
    await rename(temp, path);
  }
  async function loadOne(providerId: StoredProvider) {
    let encrypted: Buffer;
    try {
      encrypted = await readFile(pathFor(providerId));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    await requireEncryption();
    const value = (await safeStorage.decryptStringAsync(encrypted)).result;
    if (providerId === "deepseek" && !value.startsWith("{"))
      return { providerId, key: value, connectionId: "legacy-deepseek" };
    const parsed = JSON.parse(value);
    if (
      (parsed?.providerId ?? "deepseek") !== providerId ||
      typeof parsed?.key !== "string" ||
      typeof parsed.connectionId !== "string"
    )
      throw new Error("无法识别已保存的连接。");
    return { providerId, key: parsed.key, connectionId: parsed.connectionId };
  }
  async function listGatewayIds(): Promise<StoredProvider[]> {
    try {
      const files = await readdir(dir);
      return files
        .filter((name) => name.endsWith(".enc"))
        .map((name) => name.slice(0, -4))
        .filter((id): id is `gw-${string}` => isGatewayProviderId(id))
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }
  return {
    async load() {
      const gatewayIds = await listGatewayIds();
      const entries = await Promise.all([
        ...apiProviderIds.map(loadOne),
        loadOne("chatgpt"),
        ...gatewayIds.map(loadOne),
      ]);
      return entries.filter((entry) => entry !== undefined);
    },
    save(providerId: string, key: string | null, connectionId: string) {
      const job = tail.then(() => save(providerId, key, connectionId));
      tail = job.catch(() => {});
      return job;
    },
    flush: () => tail,
  };
}
