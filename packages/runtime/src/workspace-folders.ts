import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { asc, eq, isNull, or, sql } from "drizzle-orm";
import type { DomainDb } from "./domain/storage/db.js";
import { workspaceFolders } from "./domain/storage/schema/index.js";
import { AppError } from "./errors.js";
import type { WorkspaceFolderDto } from "./rpc/types.js";
import { nowIso } from "./utils.js";

type FolderRow = typeof workspaceFolders.$inferSelect;

function normalizePathForCompare(p: string): string {
  const abs = resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function defaultFolderName(absPath: string): string {
  const base = basename(absPath).trim();
  return (base || absPath).slice(0, 60);
}

function rowToDto(row: FolderRow): WorkspaceFolderDto | undefined {
  const rawPath = row.path?.trim();
  if (!rawPath) return undefined;
  return {
    folderId: row.folderId,
    name: row.name,
    path: resolve(rawPath),
    sortOrder: row.sortOrder,
    collapsed: Boolean(row.collapsed),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * SQLite-backed repository for real working-directory folders bound to local paths.
 * Conversations created under a folder run with that folder's `path` as their Pi `cwd`.
 */
export class WorkspaceFolderStore {
  private readonly domainDb: DomainDb;

  constructor(domainDb: DomainDb) {
    this.domainDb = domainDb;
  }

  /**
   * Removes legacy virtual folders that have no local working directory bound.
   * Returns removed folder IDs so callers can clear `session_meta.groupId` cleanly.
   */
  purgeVirtualFolders(): string[] {
    return this.domainDb.runTransaction(() => {
      const legacy = this.domainDb.orm
        .select({ folderId: workspaceFolders.folderId })
        .from(workspaceFolders)
        .where(or(isNull(workspaceFolders.path), sql`trim(${workspaceFolders.path}) = ''`))
        .all()
        .map((row) => row.folderId);
      if (legacy.length === 0) return [];
      this.domainDb.orm
        .delete(workspaceFolders)
        .where(or(isNull(workspaceFolders.path), sql`trim(${workspaceFolders.path}) = ''`))
        .run();
      return legacy;
    });
  }

  list(): WorkspaceFolderDto[] {
    return this.domainDb.orm
      .select()
      .from(workspaceFolders)
      .orderBy(asc(workspaceFolders.sortOrder), asc(workspaceFolders.createdAt))
      .all()
      .flatMap((row) => {
        const dto = rowToDto(row);
        return dto ? [dto] : [];
      });
  }

  get(folderId: string): WorkspaceFolderDto | undefined {
    const row = this.domainDb.orm
      .select()
      .from(workspaceFolders)
      .where(eq(workspaceFolders.folderId, folderId))
      .get();
    return row ? rowToDto(row) : undefined;
  }

  create(rawPath: string, name?: string): WorkspaceFolderDto {
    const trimmedPath = rawPath.trim();
    if (!trimmedPath) {
      throw new AppError("BAD_REQUEST", "请选择本地工作目录");
    }
    const absPath = resolve(trimmedPath);
    let isDir = false;
    try {
      isDir = statSync(absPath).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) {
      throw new AppError("BAD_REQUEST", `工作目录不存在或不是文件夹：${absPath}`);
    }

    const compareKey = normalizePathForCompare(absPath);
    const duplicate = this.list().find(
      (folder) => normalizePathForCompare(folder.path) === compareKey,
    );
    if (duplicate) {
      throw new AppError("CONFLICT", `该工作目录已添加为「${duplicate.name}」`);
    }

    const resolvedName = (name?.trim() || defaultFolderName(absPath)).slice(0, 60);
    const ts = nowIso();
    const maxRow = this.domainDb.orm
      .select({ maxOrder: sql<number>`coalesce(max(${workspaceFolders.sortOrder}), -1)` })
      .from(workspaceFolders)
      .get();
    const row: FolderRow = {
      folderId: `fld_${randomUUID()}`,
      name: resolvedName,
      path: absPath,
      sortOrder: Number(maxRow?.maxOrder ?? -1) + 1,
      collapsed: false,
      createdAt: ts,
      updatedAt: ts,
    };
    this.domainDb.orm.insert(workspaceFolders).values(row).run();
    const dto = rowToDto(row);
    if (!dto) {
      throw new AppError("INTERNAL", "创建工作目录失败");
    }
    return dto;
  }

  rename(folderId: string, name: string): WorkspaceFolderDto {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new AppError("BAD_REQUEST", "工作目录名称不能为空");
    }
    const existing = this.get(folderId);
    if (!existing) {
      throw new AppError("NOT_FOUND", `工作目录不存在：${folderId}`);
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
      throw new AppError("NOT_FOUND", `工作目录不存在：${folderId}`);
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
