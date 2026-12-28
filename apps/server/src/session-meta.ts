import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface SessionMetaEntry {
  archived?: boolean;
  pinned?: boolean;
  unread?: boolean;
  groupId?: string;
}

export type SessionMetaMap = Record<string, SessionMetaEntry>;

const META_FILENAME = "sessions-meta.json";

export class SessionMetaStore {
  private readonly filePath: string;
  private data: SessionMetaMap = {};
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(sessionsDir: string) {
    this.filePath = join(sessionsDir, META_FILENAME);
  }

  async load(): Promise<void> {
    if (!existsSync(this.filePath)) {
      this.data = {};
      return;
    }
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        this.data = parsed as SessionMetaMap;
      } else {
        this.data = {};
      }
    } catch {
      this.data = {};
    }
  }

  get(sessionId: string): SessionMetaEntry {
    return this.data[sessionId] ?? {};
  }

  set(sessionId: string, patch: Partial<SessionMetaEntry>): SessionMetaEntry {
    const prev = this.data[sessionId] ?? {};
    const next: SessionMetaEntry = { ...prev, ...patch };
    if (!next.archived) delete next.archived;
    if (!next.pinned) delete next.pinned;
    if (!next.unread) delete next.unread;
    if (!next.groupId) delete next.groupId;

    if (Object.keys(next).length === 0) {
      delete this.data[sessionId];
    } else {
      this.data[sessionId] = next;
    }
    void this.persist();
    return next;
  }

  delete(sessionId: string): void {
    if (!(sessionId in this.data)) return;
    delete this.data[sessionId];
    void this.persist();
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.data, null, 2);
    const task = this.writeQueue.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      await writeFile(tmpPath, snapshot, "utf8");
      await rename(tmpPath, this.filePath);
    });
    this.writeQueue = task.catch(() => {
      // Keep future writes running even if a transient filesystem error occurs.
    });
    return task;
  }
}
