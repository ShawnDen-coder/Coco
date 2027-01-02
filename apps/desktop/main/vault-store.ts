import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { resolveCocoDataDir } from "./profile-path.js";

const MAX_RECENT_VAULTS = 8;

export interface VaultRegistry {
  currentPath?: string;
  recentPaths: string[];
}

function normalizeForCompare(p: string): string {
  const abs = resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export function loadVaultRegistry(userDataDir: string): VaultRegistry {
  const filePath = join(userDataDir, "vaults.json");
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { recentPaths: [] };
    }
    const obj = raw as { currentPath?: unknown; recentPaths?: unknown };
    const currentPath =
      typeof obj.currentPath === "string" && obj.currentPath.trim()
        ? resolve(obj.currentPath.trim())
        : undefined;
    const recentPaths = Array.isArray(obj.recentPaths)
      ? obj.recentPaths
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => resolve(item.trim()))
          .slice(0, MAX_RECENT_VAULTS)
      : [];
    return { currentPath, recentPaths };
  } catch {
    return { recentPaths: [] };
  }
}

export function saveVaultRegistry(userDataDir: string, registry: VaultRegistry): void {
  mkdirSync(userDataDir, { recursive: true });
  const filePath = join(userDataDir, "vaults.json");
  const tempPath = `${filePath}.tmp`;
  writeFileSync(tempPath, JSON.stringify(registry, null, 2), "utf8");
  renameSync(tempPath, filePath);
}

export function recordVaultPath(registry: VaultRegistry, vaultPath: string): VaultRegistry {
  const abs = resolve(vaultPath);
  const key = normalizeForCompare(abs);
  const rest = registry.recentPaths.filter((item) => normalizeForCompare(item) !== key);
  return {
    currentPath: abs,
    recentPaths: [abs, ...rest].slice(0, MAX_RECENT_VAULTS),
  };
}

export function validateVaultSelection(options: {
  home: string;
  userData: string;
  candidate: string;
  mode: "open" | "create";
}): string {
  const abs = resolveCocoDataDir({
    home: options.home,
    userData: options.userData,
    dataDir: options.candidate,
  });
  const entry = lstatSync(abs, { throwIfNoEntry: false });
  if (!entry) {
    if (options.mode === "open") {
      throw new Error("所选目录不存在。");
    }
    return abs;
  }
  if (!entry.isDirectory()) {
    throw new Error("请选择有效的文件夹。");
  }
  const hasDb = existsSync(join(abs, "coco.sqlite"));
  const items = readdirSync(abs);
  if (options.mode === "create" && items.length > 0) {
    throw new Error("新建数据目录必须是空文件夹，请选择或创建一个空目录。");
  }
  if (options.mode === "open" && !hasDb && items.length > 0) {
    throw new Error("所选文件夹不是 Coco 数据目录（未找到 coco.sqlite）。");
  }
  return abs;
}

export function resolveInitialVaultDir(options: {
  home: string;
  userData: string;
  envDataDir?: string;
  testProfile?: boolean;
}): { dataDir: string; isEnvOverride: boolean; registry: VaultRegistry } {
  const registry = loadVaultRegistry(options.userData);
  const explicit = options.envDataDir?.trim();
  if (explicit) {
    return {
      dataDir: resolveCocoDataDir({
        home: options.home,
        userData: options.userData,
        dataDir: explicit,
        testProfile: options.testProfile,
      }),
      isEnvOverride: true,
      registry,
    };
  }
  if (!options.testProfile && registry.currentPath) {
    try {
      const candidate = resolveCocoDataDir({
        home: options.home,
        userData: options.userData,
        dataDir: registry.currentPath,
      });
      if (existsSync(candidate) && lstatSync(candidate).isDirectory()) {
        return {
          dataDir: candidate,
          isEnvOverride: false,
          registry: recordVaultPath(registry, candidate),
        };
      }
    } catch {
      // Fall back to default data directory if the previously selected vault is unavailable.
    }
  }
  const dataDir = resolveCocoDataDir({
    home: options.home,
    userData: options.userData,
    testProfile: options.testProfile,
  });
  return {
    dataDir,
    isEnvOverride: false,
    registry: options.testProfile ? registry : recordVaultPath(registry, dataDir),
  };
}

export function ensureParentDir(filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
}
