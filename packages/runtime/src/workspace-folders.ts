import { randomUUID } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import type { DomainDb } from "./domain/storage/db.js";
import { workspaceFolders } from "./domain/storage/schema/index.js";
import { AppError } from "./errors.js";
import type { WorkspaceFolderDto } from "./rpc/types.js";
import { nowIso } from "./utils.js";

type FolderRow = typeof workspaceFolders.$inferSelect;

function rowToDto(row: FolderRow): WorkspaceFolderDto {
  return {
    folderId: row.folderId,
    name: row.name,
    sortOrder: row.sortOrder,
    collapsed: Boolean(row.collapsed),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * SQLite-backed repository for lightweight, non-technical workspace folders.
 * Sessions reference folders via `session_meta.groupId`.
 */
export class WorkspaceFolderStore {
  private readonly domainDb: DomainDb;

  constructor(domainDb: DomainDb) {
    this.domainDb = domainDb;
  }

  list(): WorkspaceFolderDto[] {
    return this.domainDb.orm
      .select()
      .from(workspaceFolders)
      .orderBy(asc(workspaceFolders.sortOrder), asc(workspaceFolders.createdAt))
      .all()
      .map(rowToDto);
  }

  get(folderId: string): WorkspaceFolderDto | undefined {
    const row = this.domainDb.orm
      .select()
      .from(workspaceFolders)
      .where(eq(workspaceFolders.folderId, folderId))
      .get();
    return row ? rowToDto(row) : undefined;
  }

  create(name: string): WorkspaceFolderDto {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new AppError("BAD_REQUEST", "文件夹名称不能为空");
    }
    const ts = nowIso();
    const maxRow = this.domainDb.orm
      .select({ maxOrder: sql<number>`coalesce(max(${workspaceFolders.sortOrder}), -1)` })
      .from(workspaceFolders)
      .get();
    const row: FolderRow = {
      folderId: `fld_${randomUUID()}`,
      name: trimmed.slice(0, 60),
      sortOrder: Number(maxRow?.maxOrder ?? -1) + 1,
      collapsed: false,
      createdAt: ts,
      updatedAt: ts,
    };
    this.domainDb.orm.insert(workspaceFolders).values(row).run();
    return rowToDto(row);
  }

  rename(folderId: string, name: string): WorkspaceFolderDto {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new AppError("BAD_REQUEST", "文件夹名称不能为空");
    }
    const existing = this.get(folderId);
    if (!existing) {
      throw new AppError("NOT_FOUND", `文件夹不存在：${folderId}`);
    }
    const updatedAt = nowIso();
    this.domainDb.orm
      .update(workspaceFolders)
      .set({ name: trimmed.slice(0, 60), updatedAt })
      .where(eq(workspaceFolders.folderId, folderId))
      .run();
    return { ...existing, name: trimmed.slice(0, 60), updatedAt };
  }

  setCollapsed(folderId: string, collapsed: boolean): WorkspaceFolderDto {
    const existing = this.get(folderId);
    if (!existing) {
      throw new AppError("NOT_FOUND", `文件夹不存在：${folderId}`);
    }
    const updatedAt = nowIso();
    this.domainDb.orm
      .update(workspaceFolders)
      .set({ collapsed, updatedAt })
      .where(eq(workspaceFolders.folderId, folderId))
      .run();
    return { ...existing, collapsed, updatedAt };
  }

  delete(folderId: string): boolean {
    const existing = this.get(folderId);
    if (!existing) return false;
    this.domainDb.orm.delete(workspaceFolders).where(eq(workspaceFolders.folderId, folderId)).run();
    return true;
  }
}
