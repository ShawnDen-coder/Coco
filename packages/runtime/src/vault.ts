import { existsSync, lstatSync, statSync } from "node:fs";
import { cp, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import { z } from "zod";
import { resolveManagedCliEntry } from "./domain/plugin-cli-installer.js";
import type { PluginHost } from "./domain/plugin-loader.js";
import { pluginStatePath } from "./domain/plugin-paths.js";
import type { DomainDb } from "./domain/storage/db.js";
import { AppError } from "./errors.js";
import type { WorkspaceFolderStore } from "./workspace-folders.js";

const UI_PREFS_FILE = "ui-prefs.json";
const MAX_UI_PREFS_BYTES = 32 * 1024;

export const VaultUiPrefsSchema = z
  .object({
    version: z.literal(1).default(1),
    theme: z.enum(["light", "dark", "system"]).optional(),
    appPrefs: z.record(z.string(), z.unknown()).optional(),
    sidebarPrefs: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type VaultUiPrefs = z.infer<typeof VaultUiPrefsSchema>;

export interface VaultMissingFolder {
  folderId: string;
  name: string;
  path: string;
}

export interface VaultCliDependencyStatus {
  pluginName: string;
  pluginTitle: string;
  dependencyId: string;
  packageName: string;
  installed: boolean;
}

export interface VaultStatusDto {
  dataDir: string;
  hasSecrets: boolean;
  missingFolders: VaultMissingFolder[];
  missingCliDeps: VaultCliDependencyStatus[];
}

export interface VaultExportResult {
  snapshotDir: string;
  manifestPath: string;
  includedEntries: string[];
}

const PORTABLE_EXPORT_ENTRIES = [
  "AGENTS.md",
  "brain",
  "agent",
  "workspaces",
  "plugins",
  "plugins.lock.json",
  "plugin-state",
  "ui-prefs.json",
];

function isExcludedPortablePath(relPosix: string): boolean {
  const lower = relPosix.toLowerCase();
  if (lower === "agent/auth.json" || lower === "brain/.pi/auth.json") return true;
  if (/^plugin-state\/[^/]+\/tools(?:\/|$)/.test(lower)) return true;
  return false;
}

export async function readVaultUiPrefs(dataDir: string): Promise<VaultUiPrefs | null> {
  const filePath = join(dataDir, UI_PREFS_FILE);
  if (!existsSync(filePath)) return null;
  try {
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.size > MAX_UI_PREFS_BYTES) return null;
    const raw = JSON.parse(await readFile(filePath, "utf8")) as unknown;
    const parsed = VaultUiPrefsSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeVaultUiPrefs(
  dataDir: string,
  input: VaultUiPrefs,
): Promise<VaultUiPrefs> {
  const parsed = VaultUiPrefsSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError("BAD_REQUEST", `UI 偏好格式无效：${parsed.error.message}`);
  }
  const serialized = JSON.stringify(parsed.data, null, 2);
  if (Buffer.byteLength(serialized, "utf8") > MAX_UI_PREFS_BYTES) {
    throw new AppError("BAD_REQUEST", "UI 偏好数据过大");
  }
  await mkdir(dataDir, { recursive: true });
  const target = join(dataDir, UI_PREFS_FILE);
  const temp = `${target}.tmp`;
  await writeFile(temp, serialized, "utf8");
  await rename(temp, target);
  return parsed.data;
}

export async function inspectVaultStatus(options: {
  dataDir: string;
  secretsDir: string;
  pluginStateRootDir: string;
  folders?: WorkspaceFolderStore;
  pluginHost?: PluginHost;
}): Promise<VaultStatusDto> {
  const missingFolders: VaultMissingFolder[] = [];
  for (const folder of options.folders?.list() ?? []) {
    let ok = false;
    try {
      ok = statSync(folder.path).isDirectory();
    } catch {
      ok = false;
    }
    if (!ok) {
      missingFolders.push({
        folderId: folder.folderId,
        name: folder.name,
        path: folder.path,
      });
    }
  }

  let hasSecrets = false;
  try {
    const files = await readdir(options.secretsDir);
    hasSecrets = files.some((name) => name.endsWith(".enc") || name === "auth.json");
  } catch {
    hasSecrets = false;
  }

  const missingCliDeps: VaultCliDependencyStatus[] = [];
  for (const active of options.pluginHost?.listActivated() ?? []) {
    const manifest = options.pluginHost?.getManifest(active.name);
    for (const dep of manifest?.cliDependencies ?? []) {
      const stateDir = pluginStatePath(options.pluginStateRootDir, active.name);
      const installed = Boolean(resolveManagedCliEntry(stateDir, dep));
      if (!installed) {
        missingCliDeps.push({
          pluginName: active.name,
          pluginTitle: active.title,
          dependencyId: dep.id,
          packageName: dep.package,
          installed: false,
        });
      }
    }
  }

  return {
    dataDir: resolve(options.dataDir),
    hasSecrets,
    missingFolders,
    missingCliDeps,
  };
}

function formatBackupStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export async function exportVaultSnapshot(options: {
  domainDb: DomainDb;
  dataDir: string;
  destRootDir: string;
  folders?: WorkspaceFolderStore;
}): Promise<VaultExportResult> {
  const dataDir = resolve(options.dataDir);
  const destRoot = resolve(options.destRootDir);
  let destIsDir = false;
  try {
    destIsDir = statSync(destRoot).isDirectory();
  } catch {
    destIsDir = false;
  }
  if (!destIsDir) {
    throw new AppError("BAD_REQUEST", `导出目标目录不存在：${destRoot}`);
  }
  if (isInsideRoot(dataDir, destRoot)) {
    throw new AppError("BAD_REQUEST", "不能将备份导出到当前数据目录内部。");
  }

  const snapshotDir = join(destRoot, `coco-vault-backup-${formatBackupStamp()}`);
  await mkdir(snapshotDir, { recursive: false });
  const includedEntries: string[] = [];

  try {
    // Produce a consistent single-file SQLite snapshot while Coco is running.
    const dbTarget = join(snapshotDir, "coco.sqlite");
    const escapedTarget = dbTarget.replaceAll("'", "''");
    options.domainDb.db.exec(`VACUUM INTO '${escapedTarget}'`);
    includedEntries.push("coco.sqlite");

    for (const entry of PORTABLE_EXPORT_ENTRIES) {
      const from = join(dataDir, entry);
      if (!lstatSync(from, { throwIfNoEntry: false })) continue;
      await cp(from, join(snapshotDir, entry), {
        recursive: true,
        force: false,
        errorOnExist: true,
        async filter(currentPath) {
          const relPosix = relative(dataDir, currentPath).split(sep).join("/");
          if (isExcludedPortablePath(relPosix)) return false;
          const st = await lstat(currentPath);
          return st.isFile() || st.isDirectory();
        },
      });
      includedEntries.push(entry);
    }

    const manifestPath = join(snapshotDir, "coco-vault-manifest.json");
    await writeFile(
      manifestPath,
      JSON.stringify(
        {
          format: "coco-vault-backup",
          version: 1,
          exportedAt: new Date().toISOString(),
          platform: process.platform,
          schemaVersion: options.domainDb.getSchemaVersion(),
          includedEntries,
          excludedEntries: [
            "secrets/",
            "plugin-state/*/tools/",
            "tools/",
            "backups/",
            "snapshots/",
            ".coco.lock",
            "agent/auth.json",
            "brain/.pi/auth.json",
          ],
          workspaceFolders: (options.folders?.list() ?? []).map((f) => ({
            folderId: f.folderId,
            name: f.name,
            path: f.path,
          })),
        },
        null,
        2,
      ),
      "utf8",
    );

    return { snapshotDir, manifestPath, includedEntries };
  } catch (err) {
    await rm(snapshotDir, { recursive: true, force: true }).catch(() => {});
    if (err instanceof AppError) throw err;
    throw new AppError(
      "INTERNAL",
      `导出数据目录快照失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
