import { join, resolve } from "node:path";
import { openDomainDb } from "../dist/domain/storage/db.js";
import { acquireInstanceLock } from "../dist/domain/storage/lock.js";

// Default to a development database, never silently open the personal desktop profile.
const dir = resolve(process.env.DATA_DIR || ".data");
const lock = acquireInstanceLock(dir);
try {
  const db = await openDomainDb({ dbPath: join(dir, "coco.sqlite") });
  try {
    console.log(`Coco schema v${db.getSchemaVersion()}: ${db.dbPath}`);
  } finally {
    db.close();
  }
} finally {
  lock.release();
}
