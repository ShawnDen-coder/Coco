import { desc } from "drizzle-orm";
import { index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { DEFAULT_STALE_AFTER_MS } from "../../../constants.js";
import type { JobRunStatus, MisfirePolicy, ScheduleTargetMode } from "../../../types/primitives.js";

export const jobs = sqliteTable("jobs", {
  jobId: text("job_id").primaryKey(),
  title: text("title").notNull().default(""),
  prompt: text("prompt").notNull().default(""),
  modelJson: text("model_json"),
  targetMode: text("target_mode").$type<ScheduleTargetMode>().notNull().default("new_session"),
  targetSessionId: text("target_session_id"),
  ownerActorId: text("owner_actor_id").notNull(),
  triggerJson: text("trigger_json").notNull(),
  misfirePolicy: text("misfire_policy").$type<MisfirePolicy>().notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  staleAfterMs: integer("stale_after_ms").notNull().default(DEFAULT_STALE_AFTER_MS),
  nextRunAt: text("next_run_at"),
  lastSuccessAt: text("last_success_at"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export const jobRuns = sqliteTable(
  "job_runs",
  {
    runId: text("run_id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.jobId, { onDelete: "cascade" }),
    sessionId: text("session_id"),
    scheduledFor: text("scheduled_for").notNull(),
    triggerSource: text("trigger_source").$type<"schedule" | "manual">().notNull(),
    status: text("status").$type<JobRunStatus>().notNull(),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: text("lease_expires_at"),
    fencingToken: integer("fencing_token").notNull().default(0),
    errorMessage: text("error_message"),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
  },
  (table) => [
    unique().on(table.jobId, table.scheduledFor),
    index("idx_job_runs_job_started").on(table.jobId, desc(table.startedAt)),
    index("idx_job_runs_status_lease").on(table.status, table.leaseExpiresAt),
  ],
);
