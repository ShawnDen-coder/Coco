import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { AppError } from "../../errors.js";

const LOCK_FILENAME = ".coco.lock";

interface LockPayload {
  token: string;
  pid: number;
  hostname: string;
  startedAt: string;
}

export interface InstanceLock {
  readonly lockPath: string;
  readonly token: string;
  release(): void;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // EPERM means the process exists under another user.
    return code === "EPERM";
  }
}

function readLockPayload(lockPath: string): LockPayload | null {
  try {
    const raw = readFileSync(lockPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<LockPayload>;
    if (
      typeof parsed.token === "string" &&
      typeof parsed.pid === "number" &&
      typeof parsed.hostname === "string"
    ) {
      return {
        token: parsed.token,
        pid: parsed.pid,
        hostname: parsed.hostname,
        startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : "",
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeLockExclusive(lockPath: string, payload: LockPayload): void {
  const fd = openSync(lockPath, "wx", 0o600);
  try {
    writeSync(fd, JSON.stringify(payload, null, 2), 0, "utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * Acquires an exclusive instance lock file in `dataDir` to prevent two Coco runtime
 * processes from opening and mutating the same SQLite database simultaneously.
 */
export function acquireInstanceLock(dataDir: string): InstanceLock {
  mkdirSync(dataDir, { recursive: true });
  const lockPath = join(dataDir, LOCK_FILENAME);
  const currentHost = hostname();
  const payload: LockPayload = {
    token: randomUUID(),
    pid: process.pid,
    hostname: currentHost,
    startedAt: new Date().toISOString(),
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeLockExclusive(lockPath, payload);
      let released = false;
      return {
        lockPath,
        token: payload.token,
        release: () => {
          if (released) return;
          released = true;
          const current = readLockPayload(lockPath);
          if (current?.token === payload.token) {
            try {
              unlinkSync(lockPath);
            } catch {
              // Ignore if already removed during cleanup.
            }
          }
        },
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;

      const existing = readLockPayload(lockPath);
      if (existing && existing.hostname === currentHost && !isProcessAlive(existing.pid)) {
        try {
          unlinkSync(lockPath);
          continue;
        } catch {
          // Another process raced us; fall through to conflict error.
        }
      } else if (!existing && existsSync(lockPath) && attempt === 0) {
        // Corrupt or empty lock file from an abrupt crash; try reclaiming once.
        try {
          unlinkSync(lockPath);
          continue;
        } catch {
          // Fall through to conflict error.
        }
      }

      const ownerInfo = existing
        ? `pid=${existing.pid}, host=${existing.hostname}, startedAt=${existing.startedAt}`
        : "unknown owner";
      throw new AppError(
        "CONFLICT",
        `Another Coco server instance is already running (${ownerInfo}). Lock: ${lockPath}`,
      );
    }
  }

  throw new AppError("CONFLICT", `Failed to acquire Coco instance lock: ${lockPath}`);
}
