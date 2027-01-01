import type { DatabaseSync } from "node:sqlite";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
export type DomainOrm = NodeSQLiteDatabase & { $client: DatabaseSync };

export interface DomainDbOptions {
  dbPath: string;
  backupDir?: string;
  busyTimeoutMs?: number;
}
