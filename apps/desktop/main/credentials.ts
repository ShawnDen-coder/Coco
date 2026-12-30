import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeStorage } from "electron";

async function requireEncryption() {
  if (
    !(await safeStorage.isAsyncEncryptionAvailable()) ||
    (process.platform === "linux" &&
      ["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend()))
  )
    throw new Error("系统安全存储不可用，请先解锁系统密钥环。");
}
export function createCredentialStore(dataDir: string) {
  const dir = join(dataDir, "secrets");
  const path = join(dir, "deepseek.enc");
  let tail = Promise.resolve();
  async function save(key: string | null) {
    if (key === null) {
      await rm(path, { force: true });
      return;
    }
    await requireEncryption();
    const encrypted = await safeStorage.encryptStringAsync(key);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temp = `${path}.tmp`;
    await writeFile(temp, encrypted, { mode: 0o600 });
    await rename(temp, path);
  }
  return {
    async load() {
      let encrypted: Buffer;
      try {
        encrypted = await readFile(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
      await requireEncryption();
      return (await safeStorage.decryptStringAsync(encrypted)).result;
    },
    save(key: string | null) {
      const job = tail.then(() => save(key));
      tail = job.catch(() => {});
      return job;
    },
    flush: () => tail,
  };
}
