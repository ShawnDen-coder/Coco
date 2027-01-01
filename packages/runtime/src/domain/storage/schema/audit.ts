import { desc } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
export type AuditOutcome = "ok" | "denied" | "error" | "unknown";

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    auditId: text("audit_id").primaryKey(),
    ts: text("ts").notNull(),
    actorId: text("actor_id").notNull(),
    ownerActorId: text("owner_actor_id"),
    grantId: text("grant_id"),
    action: text("action").notNull(),
    targetUri: text("target_uri"),
    outcome: text("outcome").$type<AuditOutcome>().notNull(),
    detailJson: text("detail_json"),
    sessionId: text("session_id"),
    toolCallId: text("tool_call_id"),
    changesetId: text("changeset_id"),
    approvalId: text("approval_id"),
    cliName: text("cli_name"),
    cliVersion: text("cli_version"),
    commandPath: text("command_path"),
    mode: text("mode"),
    exitCode: integer("exit_code"),
    durationMs: integer("duration_ms"),
    dataRef: text("data_ref"),
  },
  (table) => [
    index("idx_audit_logs_ts").on(desc(table.ts)),
    index("idx_audit_logs_actor").on(table.actorId, desc(table.ts)),
    index("idx_audit_logs_session").on(table.sessionId, desc(table.ts)),
    index("idx_audit_logs_cli").on(table.cliName, desc(table.ts)),
  ],
);
