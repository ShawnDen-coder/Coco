import { describe, expect, it, vi } from "vitest";
import type { CocoBridge } from "../src/bridge/index.js";
import { createAuditLogger } from "../src/domain/audit.js";
import { createScheduler } from "../src/domain/scheduler.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import type { CocoEvent } from "../src/rpc/types.js";
import { createScheduledPromptExecutor } from "../src/scheduled-prompts.js";

function createStubBridge(options: {
  sessionId?: string;
  initialStatus?: "idle" | "running";
  accessError?: boolean;
  selectModelError?: string;
  eventsAfterSend?: Array<Omit<CocoEvent, "seq" | "ts">>;
}) {
  const sessionId = options.sessionId ?? "sess-new-1";
  let listeners: Array<(event: CocoEvent) => void> = [];
  let seq = 1;
  const unreadIds: string[] = [];
  const sentPrompts: Array<{ sessionId: string; text: string; clientRequestId?: string }> = [];
  const selectedModels: Array<{
    sessionId: string;
    provider: string;
    modelId: string;
    thinkingLevel?: string;
  }> = [];

  const emit = (payload: Omit<CocoEvent, "seq" | "ts">) => {
    seq += 1;
    const event = { ...payload, seq, ts: new Date().toISOString() } as CocoEvent;
    for (const cb of listeners) cb(event);
  };

  const bridge = {
    createSession: vi.fn(async ({ title }: { title?: string }) => ({
      sessionId,
      session: { sessionId, title: title ?? "新对话" },
    })),
    assertSessionAccess: vi.fn((id: string) => {
      if (options.accessError) throw new Error(`No access to ${id}`);
    }),
    getSnapshotOrLoad: vi.fn(async (id: string) => ({
      sessionId: id,
      status: options.initialStatus ?? "idle",
      activeModel: null,
      lastSeq: seq,
    })),
    selectModel: vi.fn(async (input) => {
      if (options.selectModelError) throw new Error(options.selectModelError);
      selectedModels.push(input);
      return input;
    }),
    markSessionUnread: vi.fn((id: string) => {
      unreadIds.push(id);
    }),
    subscribe: vi.fn(async function* (_afterSeq: number, signal?: AbortSignal) {
      const queue: CocoEvent[] = [];
      let notify: (() => void) | null = null;
      const listener = (event: CocoEvent) => {
        queue.push(event);
        notify?.();
        notify = null;
      };
      listeners.push(listener);
      const onAbort = () => {
        notify?.();
        notify = null;
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        while (!signal?.aborted) {
          if (queue.length === 0) {
            await new Promise<void>((resolve) => {
              notify = resolve;
            });
            continue;
          }
          const next = queue.shift();
          if (next) yield next;
        }
      } finally {
        listeners = listeners.filter((l) => l !== listener);
        signal?.removeEventListener("abort", onAbort);
      }
    }),
    send: vi.fn(async (input: { sessionId: string; text: string; clientRequestId?: string }) => {
      sentPrompts.push(input);
      queueMicrotask(() => {
        for (const ev of options.eventsAfterSend ?? []) emit(ev);
      });
      return { accepted: true, dispatch: "started" };
    }),
  } as unknown as CocoBridge;

  return { bridge, unreadIds, sentPrompts, selectedModels };
}

describe("Scheduler guarantees", () => {
  it("runs a prompt job in a new session, binds model, records sessionId, and marks unread on completion", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const stub = createStubBridge({
        sessionId: "sess-weekly",
        eventsAfterSend: [
          { type: "session_status", sessionId: "sess-weekly", status: "running" },
          { type: "session_status", sessionId: "sess-weekly", status: "idle" },
        ],
      });
      const scheduler = createScheduler({
        domainDb: db,
        executePrompt: createScheduledPromptExecutor(() => stub.bridge),
      });
      const job = scheduler.upsertJob({
        title: "每周 PR 巡检",
        prompt: "总结本周高性价比 PR",
        model: {
          provider: "openai",
          modelId: "gpt-4.1",
          connectionId: "conn-1",
          thinkingLevel: "high",
        },
        targetMode: "new_session",
        ownerActorId: "local-user",
        trigger: { type: "interval", everyMs: 60_000 },
        misfirePolicy: "skip",
      });

      scheduler.triggerManual(job.jobId, "local-user");
      await scheduler.stop();

      const run = scheduler.listRuns(job.jobId)[0];
      expect(run?.status).toBe("succeeded");
      expect(run?.sessionId).toBe("sess-weekly");
      expect(stub.selectedModels).toEqual([
        expect.objectContaining({
          sessionId: "sess-weekly",
          provider: "openai",
          modelId: "gpt-4.1",
          thinkingLevel: "high",
        }),
      ]);
      expect(stub.sentPrompts[0]?.text).toBe("总结本周高性价比 PR");
      expect(stub.unreadIds).toContain("sess-weekly");
    } finally {
      db.close();
    }
  });

  it("pauses as waiting_approval without auto-approving, and fails cleanly when target session is missing or busy", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const approvalStub = createStubBridge({
        sessionId: "sess-approval",
        eventsAfterSend: [
          { type: "session_status", sessionId: "sess-approval", status: "running" },
          { type: "session_status", sessionId: "sess-approval", status: "waiting_approval" },
        ],
      });
      const approvalScheduler = createScheduler({
        domainDb: db,
        executePrompt: createScheduledPromptExecutor(() => approvalStub.bridge),
      });
      const j1 = approvalScheduler.upsertJob({
        title: "需要审批的任务",
        prompt: "执行高风险修改",
        ownerActorId: "local-user",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });
      approvalScheduler.triggerManual(j1.jobId, "local-user");
      await approvalScheduler.stop();
      expect(approvalScheduler.listRuns(j1.jobId)[0]?.status).toBe("waiting_approval");
      expect(approvalStub.unreadIds).toContain("sess-approval");

      const missingStub = createStubBridge({ accessError: true });
      const missingScheduler = createScheduler({
        domainDb: db,
        executePrompt: createScheduledPromptExecutor(() => missingStub.bridge),
      });
      const j2 = missingScheduler.upsertJob({
        title: "已删除对话任务",
        prompt: "继续汇报",
        targetMode: "existing_session",
        targetSessionId: "deleted-sess",
        ownerActorId: "local-user",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });
      missingScheduler.triggerManual(j2.jobId, "local-user");
      await missingScheduler.stop();
      const missingRun = missingScheduler.listRuns(j2.jobId)[0];
      expect(missingRun?.status).toBe("failed");
      expect(missingRun?.errorMessage).toContain("目标对话已删除");

      const busyStub = createStubBridge({ sessionId: "sess-busy", initialStatus: "running" });
      const busyScheduler = createScheduler({
        domainDb: db,
        executePrompt: createScheduledPromptExecutor(() => busyStub.bridge),
      });
      const j3 = busyScheduler.upsertJob({
        title: "忙对话任务",
        prompt: "补充说明",
        targetMode: "existing_session",
        targetSessionId: "sess-busy",
        ownerActorId: "local-user",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });
      busyScheduler.triggerManual(j3.jobId, "local-user");
      await busyScheduler.stop();
      const busyRun = busyScheduler.listRuns(j3.jobId)[0];
      expect(busyRun?.status).toBe("failed");
      expect(busyRun?.errorMessage).toContain("正在运行中");
    } finally {
      db.close();
    }
  });

  it("enforces coalesce misfire policy, unique scheduled slots, and manual triggers", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const executed: string[] = [];
      const scheduler = createScheduler({
        domainDb: db,
        audit: createAuditLogger(db),
        now: () => clock,
        executePrompt: async ({ scheduledFor }) => {
          executed.push(scheduledFor);
        },
      });

      scheduler.upsertJob({
        jobId: "job-coalesce",
        title: "合并测试",
        prompt: "同步状态",
        ownerActorId: "alice",
        trigger: { type: "interval", everyMs: 60_000 },
        misfirePolicy: "coalesce",
        staleAfterMs: 300_000,
      });

      clock += 5 * 60_000;
      const tick1 = await scheduler.tick(clock);
      expect(tick1.enqueued).toBe(1);
      expect(tick1.dispatched).toBe(1);

      const tick2 = await scheduler.tick(clock);
      expect(tick2.enqueued).toBe(0);

      await scheduler.stop();
      expect(executed).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("validates cron expressions with IANA timezone and supports catch_up cap", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({
        domainDb: db,
        maxCatchUpRuns: 3,
        now: () => clock,
      });
      expect(() =>
        scheduler.upsertJob({
          jobId: "bad-cron",
          title: "错误 Cron",
          prompt: "test",
          ownerActorId: "alice",
          trigger: { type: "cron", expr: "*/5 * *", timezone: "UTC" },
          misfirePolicy: "skip",
        }),
      ).toThrow(/5 fields/i);

      const job = scheduler.upsertJob({
        jobId: "cron-job",
        title: "定时巡检",
        prompt: "巡检",
        ownerActorId: "alice",
        trigger: { type: "cron", expr: "*/10 * * * *", timezone: "Asia/Shanghai" },
        misfirePolicy: "catch_up",
      });
      expect(job.nextRunAt).toBe("2026-12-29T00:10:00.000Z");

      clock += 60 * 60_000;
      const res = await scheduler.tick(clock);
      expect(res.enqueued).toBe(3);
      await scheduler.stop();
    } finally {
      db.close();
    }
  });

  it("rejects stale worker writes via fencing_token after lease expiration takeover", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({
        domainDb: db,
        leaseDurationMs: 5_000,
        now: () => clock,
      });
      scheduler.upsertJob({
        jobId: "j1",
        title: "租约测试",
        prompt: "检查",
        ownerActorId: "alice",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });

      db.db
        .prepare(
          `INSERT INTO job_runs (run_id, job_id, scheduled_for, trigger_source, status, fencing_token)
           VALUES ('r1', 'j1', 'slot-1', 'manual', 'pending', 0)`,
        )
        .run();

      const claim1 = scheduler.claimRun("r1", "worker-old");
      expect(claim1?.fencingToken).toBe(1);
      expect(scheduler.claimRun("r1", "worker-new")).toBeNull();

      clock += 6_000;
      const claim2 = scheduler.claimRun("r1", "worker-new");
      expect(claim2?.fencingToken).toBe(2);

      expect(scheduler.renewLease("r1", 1, "worker-old")).toBe(false);
      expect(scheduler.recordRunSession("r1", 1, "sess-stale")).toBe(false);
      expect(scheduler.settleRun("r1", 1, "succeeded")).toBe(false);

      expect(scheduler.recordRunSession("r1", 2, "sess-fresh")).toBe(true);
      expect(scheduler.settleRun("r1", 2, "succeeded")).toBe(true);
      expect(scheduler.listRuns("j1")[0]?.sessionId).toBe("sess-fresh");
    } finally {
      db.close();
    }
  });

  it("recovers dangling running prompt jobs as interrupted_unknown and preserves sessionId", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const scheduler = createScheduler({ domainDb: db, audit });

      scheduler.upsertJob({
        jobId: "j-prompt",
        title: "日报",
        prompt: "生成日报",
        ownerActorId: "alice",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });

      db.db
        .prepare(
          `INSERT INTO job_runs (run_id, job_id, session_id, scheduled_for, trigger_source, status, fencing_token)
           VALUES ('run-p', 'j-prompt', 'sess-123', 's1', 'schedule', 'running', 1)`,
        )
        .run();

      const stats = scheduler.recoverOnStartup();
      expect(stats).toEqual({ interruptedUnknown: 1 });

      const run = scheduler.listRuns("j-prompt")[0];
      expect(run?.status).toBe("interrupted_unknown");
      expect(run?.sessionId).toBe("sess-123");

      const audits = audit.listRecent(10);
      expect(
        audits.some((a) => a.targetUri === "coco:job:j-prompt" && a.outcome === "unknown"),
      ).toBe(true);
    } finally {
      db.close();
    }
  });

  it("deletes jobs with run history, rejects missing jobs, and blocks deleting active runs", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      let releaseRun!: () => void;
      const runGate = new Promise<void>((resolve) => {
        releaseRun = resolve;
      });
      const scheduler = createScheduler({
        domainDb: db,
        executePrompt: async () => {
          await runGate;
        },
      });

      const ephemeral = scheduler.upsertJob({
        jobId: "ephemeral",
        title: "临时任务",
        prompt: "跑一次",
        ownerActorId: "alice",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });
      db.db
        .prepare(
          `INSERT INTO job_runs (run_id, job_id, scheduled_for, trigger_source, status, fencing_token)
           VALUES ('r-del', 'ephemeral', 'manual:2026-12-28T01:00:00.000Z:1', 'manual', 'succeeded', 1)`,
        )
        .run();

      const deleted = scheduler.deleteJob(ephemeral.jobId);
      expect(deleted.jobId).toBe("ephemeral");
      expect(scheduler.listJobs()).toHaveLength(0);
      expect(scheduler.listRuns("ephemeral")).toHaveLength(0);
      expect(() => scheduler.deleteJob("ephemeral")).toThrow(/not found/i);

      scheduler.upsertJob({
        jobId: "active-run",
        title: "运行中任务",
        prompt: "耗时执行",
        ownerActorId: "alice",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });
      scheduler.triggerManual("active-run", "alice");
      expect(() => scheduler.deleteJob("active-run")).toThrow(/正在运行中/);

      releaseRun();
      await scheduler.stop();
      expect(scheduler.deleteJob("active-run").jobId).toBe("active-run");
    } finally {
      db.close();
    }
  });
});
