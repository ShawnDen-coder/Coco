import { desc } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type {
  PersistentApprovalKind,
  PersistentApprovalStatus,
  RiskLevel,
  Role,
} from "../../../types/primitives.js";

export const standingGrants = sqliteTable("standing_grants", {
  grantId: text("grant_id").primaryKey(),
  ownerActorId: text("owner_actor_id").notNull(),
  allowedOperationsJson: text("allowed_operations_json").notNull(),
  allowedScopesJson: text("allowed_scopes_json").notNull(),
  maxRiskLevel: text("max_risk_level").$type<"read" | "draft_write">().notNull(),
  maxAffectedRows: integer("max_affected_rows").notNull(),
  expiresAt: text("expires_at").notNull(),
  revokedAt: text("revoked_at"),
  createdAt: text("created_at").notNull(),
});

export const approvals = sqliteTable(
  "approvals",
  {
    approvalId: text("approval_id").primaryKey(),
    kind: text("kind").$type<PersistentApprovalKind>().notNull(),
    status: text("status").$type<PersistentApprovalStatus>().notNull(),
    requesterActorId: text("requester_actor_id").notNull(),
    ownerActorId: text("owner_actor_id"),
    targetScope: text("target_scope").notNull(),
    sessionId: text("session_id"),
    jobRunId: text("job_run_id"),
    changesetId: text("changeset_id"),
    entityUrisJson: text("entity_uris_json").notNull(),
    riskLevel: text("risk_level").$type<RiskLevel>().notNull(),
    canonicalArgsHash: text("canonical_args_hash").notNull(),
    preimageHash: text("preimage_hash"),
    diffJson: text("diff_json").notNull(),
    requiredRole: text("required_role").$type<Role>().notNull(),
    title: text("title"),
    message: text("message"),
    expiresAt: text("expires_at").notNull(),
    decidedByActorId: text("decided_by_actor_id"),
    decidedAt: text("decided_at"),
    decisionReason: text("decision_reason"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_approvals_status_expires").on(table.status, table.expiresAt),
    index("idx_approvals_scope").on(table.targetScope, desc(table.createdAt)),
  ],
);
