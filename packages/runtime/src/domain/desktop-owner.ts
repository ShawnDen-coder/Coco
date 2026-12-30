import { AppError } from "../errors.js";
import type { DomainDb } from "./storage/db.js";

// Reuse the previous identity rather than rewriting immutable history or grants.
// A directory owned by multiple principals needs an explicit personal export.
export function resolveDesktopOwner(db: DomainDb) {
  const owners = db.db
    .prepare(`SELECT owner_actor_id AS id FROM session_meta
 UNION SELECT owner_actor_id FROM jobs
 UNION SELECT owner_actor_id FROM standing_grants
 UNION SELECT owner_actor_id FROM approvals
 UNION SELECT owner_actor_id FROM changesets
 UNION SELECT owner_actor_id FROM extension_revisions`)
    .all()
    .map((row) => row.id)
    .filter((id) => id != null);
  if (owners.length > 1 || owners.some((id) => id !== "local-user" && id !== "local-token-user")) {
    throw new AppError("CONFLICT", "无法直接打开团队或混合身份的数据目录。请先导出个人数据。");
  }
  return owners[0] === "local-token-user" ? "local-token-user" : "local-user";
}
