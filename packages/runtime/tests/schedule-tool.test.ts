import { describe, expect, it, vi } from "vitest";
import { scheduleChangeTool, scheduleListTool } from "../src/bridge/schedule-tool.js";
import { createPersistentApprovalStore } from "../src/domain/approvals.js";
import { createAuditLogger } from "../src/domain/audit.js";
import { localPrincipal } from "../src/domain/auth.js";
import { createHeadlessUiBridge } from "../src/domain/pi-ui-bridge.js";
import { createScheduler } from "../src/domain/scheduler.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("schedule_list and schedule_change agent tools", () => {
  const signal = new AbortController().signal;

  it("lists jobs read-only with compact metadata", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({ domainDb: db });
      const created = scheduler.upsertJob({
        title: "每周 OpenSandbox Issue 摘要",
        prompt: "汇总上周新增 issues 并输出摘要",
        ownerActorId: "local-user",
        trigger: { type: "cron", expr: "0 9 * * 1", timezone: "Asia/Shanghai" },
        misfirePolicy: "skip",
      });

      const listTool = scheduleListTool({ scheduler });
      const res = await listTool.execute("call-1", {}, signal, undefined, undefined as never);
      const payload = JSON.parse(res.content[0]?.type === "text" ? res.content[0].text : "{}");
      expect(payload.count).toBe(1);
      expect(payload.jobs[0]).toMatchObject({
        jobId: created.jobId,
        title: "每周 OpenSandbox Issue 摘要",
        enabled: true,
        targetMode: "new_session",
      });
      expect(payload.jobs[0]?.triggerSummary).toContain("0 9 * * 1");
    } finally {
      db.close();
    }
  });

  it("rejects invalid inputs before requesting approval", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({ domainDb: db });
      const confirmWithId = vi.fn();
      const tool = scheduleChangeTool({
        scheduler,
        uiBridge: {
          confirm: vi.fn(),
          confirmWithId,
          notifySettled: vi.fn(),
          denyAllPending: vi.fn(),
        },
        sessionId: "sess-1",
        ownerActorId: "local-user",
      });

      const badCron = await tool.execute(
        "c1",
        {
          action: "create",
          title: "非法规则",
          prompt: "test",
          trigger: { type: "cron", expr: "0 9 *", timezone: "Asia/Shanghai" },
        },
        signal,
        undefined,
        undefined as never,
      );
      expect(badCron.details?.outcome).toBe("rejected");
      expect(confirmWithId).not.toHaveBeenCalled();

      const missingJob = await tool.execute(
        "c2",
        { action: "delete", jobId: "does-not-exist" },
        signal,
        undefined,
        undefined as never,
      );
      expect(missingJob.details?.outcome).toBe("rejected");
      expect(confirmWithId).not.toHaveBeenCalled();

      const emptyPrompt = await tool.execute(
        "c3",
        { action: "create", title: "空提示词", prompt: "   ", trigger: { type: "manual" } },
        signal,
        undefined,
        undefined as never,
      );
      expect(emptyPrompt.details?.outcome).toBe("rejected");
      expect(confirmWithId).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });

  it("fails closed when uiBridge is missing, denied, or timed out", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({ domainDb: db });
      const baseInput = {
        action: "create" as const,
        title: "周报任务",
        prompt: "汇总本周进展",
        trigger: { type: "cron" as const, expr: "0 9 * * 1", timezone: "Asia/Shanghai" },
      };

      // Missing uiBridge
      const noBridgeTool = scheduleChangeTool({
        scheduler,
        sessionId: "sess-1",
        ownerActorId: "local-user",
      });
      const r1 = await noBridgeTool.execute("c1", baseInput, signal, undefined, undefined as never);
      expect(r1.details?.outcome).toBe("rejected");
      expect(scheduler.listJobs()).toHaveLength(0);

      // User denies
      const approvals = createPersistentApprovalStore(db);
      const denyBridge = createHeadlessUiBridge({
        approvals,
        defaultTimeoutMs: 5_000,
        onApprovalCreated: (record) => {
          expect(record.kind).toBe("schedule_change");
          denyBridge.notifySettled(record.approvalId, false);
        },
      });
      const denyTool = scheduleChangeTool({
        scheduler,
        uiBridge: denyBridge,
        sessionId: "sess-1",
        ownerActorId: "local-user",
      });
      const r2 = await denyTool.execute("c2", baseInput, signal, undefined, undefined as never);
      expect(r2.details?.outcome).toBe("rejected");
      expect(scheduler.listJobs()).toHaveLength(0);

      // Timeout auto-denial
      const timeoutBridge = createHeadlessUiBridge({
        approvals,
        defaultTimeoutMs: 20,
      });
      const timeoutTool = scheduleChangeTool({
        scheduler,
        uiBridge: timeoutBridge,
        sessionId: "sess-1",
        ownerActorId: "local-user",
      });
      const r3 = await timeoutTool.execute("c3", baseInput, signal, undefined, undefined as never);
      expect(r3.details?.outcome).toBe("rejected");
      expect(scheduler.listJobs()).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it("creates, partially updates, pauses/enables, and deletes with schedule_change approval and audit logs", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const approvals = createPersistentApprovalStore(db, { audit });
      const scheduler = createScheduler({ domainDb: db, audit });
      const seenApprovals: Array<{ kind: string; riskLevel: string; diffCount: number }> = [];

      const uiBridge = createHeadlessUiBridge({
        approvals,
        defaultTimeoutMs: 5_000,
        onApprovalCreated: (record) => {
          seenApprovals.push({
            kind: record.kind,
            riskLevel: record.riskLevel,
            diffCount: record.serverComputedDiff.length,
          });
          approvals.resolve({
            approvalId: record.approvalId,
            targetScope: record.targetScope,
            decision: "approve",
            expectedCanonicalArgsHash: record.canonicalArgsHash,
            actor: localPrincipal("local-user"),
          });
          uiBridge.notifySettled(record.approvalId, true);
        },
      });

      const tool = scheduleChangeTool({
        scheduler,
        uiBridge,
        audit,
        sessionId: "sess-chat-42",
        ownerActorId: "local-user",
        getTimezone: () => "Asia/Shanghai",
      });

      // Create (uses current session when targetMode = existing_session without targetSessionId)
      const createRes = await tool.execute(
        "c-create",
        {
          action: "create",
          title: "OpenSandbox 每周 Issue 摘要",
          prompt: "拉取上周新增 issues 并做摘要",
          trigger: { type: "cron", expr: "0 9 * * 1", timezone: "" },
          targetMode: "existing_session",
        },
        signal,
        undefined,
        undefined as never,
      );
      expect(createRes.details?.outcome).toBe("confirmed");
      const savedAfterCreate = scheduler.listJobs()[0];
      if (!savedAfterCreate) throw new Error("Expected job to be created");
      const createdJobId = savedAfterCreate.jobId;
      expect(savedAfterCreate.targetSessionId).toBe("sess-chat-42");
      expect(savedAfterCreate.trigger).toEqual({
        type: "cron",
        expr: "0 9 * * 1",
        timezone: "Asia/Shanghai",
      });

      // Manually set custom misfirePolicy + model to ensure partial update preserves them!
      scheduler.upsertJob({
        jobId: createdJobId,
        title: savedAfterCreate.title,
        prompt: savedAfterCreate.prompt,
        model: { provider: "openai", modelId: "gpt-4.1", connectionId: "c1" },
        targetMode: "existing_session",
        targetSessionId: "sess-chat-42",
        ownerActorId: "local-user",
        trigger: savedAfterCreate.trigger,
        misfirePolicy: "coalesce",
      });

      // Update title only
      const updateRes = await tool.execute(
        "c-update",
        { action: "update", jobId: createdJobId, title: "OpenSandbox 周报" },
        signal,
        undefined,
        undefined as never,
      );
      expect(updateRes.details?.outcome).toBe("confirmed");
      const afterUpdate = scheduler.listJobs()[0];
      expect(afterUpdate?.title).toBe("OpenSandbox 周报");
      expect(afterUpdate?.misfirePolicy).toBe("coalesce");
      expect(afterUpdate?.model?.modelId).toBe("gpt-4.1");

      // Unchanged update short-circuits without approval prompt
      const prevApprovalCount = seenApprovals.length;
      const noopRes = await tool.execute(
        "c-noop",
        { action: "update", jobId: createdJobId, title: "OpenSandbox 周报" },
        signal,
        undefined,
        undefined as never,
      );
      expect(noopRes.details?.unchanged).toBe(true);
      expect(seenApprovals.length).toBe(prevApprovalCount);

      // Pause
      const pauseRes = await tool.execute(
        "c-pause",
        { action: "set_enabled", jobId: createdJobId, enabled: false },
        signal,
        undefined,
        undefined as never,
      );
      expect(pauseRes.details?.outcome).toBe("confirmed");
      expect(scheduler.listJobs()[0]?.enabled).toBe(false);

      // Delete (must use destructive riskLevel!)
      const delRes = await tool.execute(
        "c-del",
        { action: "delete", jobId: createdJobId },
        signal,
        undefined,
        undefined as never,
      );
      expect(delRes.details?.outcome).toBe("confirmed");
      expect(scheduler.listJobs()).toHaveLength(0);

      expect(seenApprovals.every((a) => a.kind === "schedule_change")).toBe(true);
      expect(seenApprovals[1]?.diffCount).toBe(1);
      expect(seenApprovals[seenApprovals.length - 1]?.riskLevel).toBe("destructive");

      const actions = audit.listRecent(20).map((a) => a.action);
      expect(actions).toContain("scheduler.agent_create");
      expect(actions).toContain("scheduler.agent_update");
      expect(actions).toContain("scheduler.agent_setEnabled");
      expect(actions).toContain("scheduler.agent_delete");
    } finally {
      db.close();
    }
  });

  it("returns rejection message instead of throwing when deleting an actively running job", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const scheduler = createScheduler({
        domainDb: db,
        executePrompt: async () => {
          await gate;
        },
      });
      const job = scheduler.upsertJob({
        title: "运行中",
        prompt: "slow",
        ownerActorId: "local-user",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });
      scheduler.triggerManual(job.jobId, "local-user");

      const approvals = createPersistentApprovalStore(db);
      const uiBridge = createHeadlessUiBridge({
        approvals,
        defaultTimeoutMs: 5_000,
        onApprovalCreated: (record) => uiBridge.notifySettled(record.approvalId, true),
      });
      const tool = scheduleChangeTool({
        scheduler,
        uiBridge,
        sessionId: "sess-1",
        ownerActorId: "local-user",
      });

      const res = await tool.execute(
        "c-del-active",
        { action: "delete", jobId: job.jobId },
        signal,
        undefined,
        undefined as never,
      );
      expect(res.details?.outcome).toBe("rejected");
      expect(res.content[0]?.type === "text" ? res.content[0].text : "").toContain("正在运行中");

      release();
      await scheduler.stop();
    } finally {
      db.close();
    }
  });

  it("attaches scheduleDraft on create/update and respects user-edited saves via appliedJobId", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({ domainDb: db });
      const seenDrafts: Array<Record<string, unknown> | undefined> = [];
      const tool = scheduleChangeTool({
        scheduler,
        uiBridge: {
          confirm: vi.fn(),
          notifySettled: vi.fn(),
          denyAllPending: vi.fn(),
          confirmWithId: vi.fn(async (req) => {
            seenDrafts.push(req.scheduleDraft as Record<string, unknown> | undefined);
            // Simulate user tweaking title/prompt/time inside ScheduleDialog and saving via RPC.
            const saved = scheduler.upsertJob({
              title: "用户调整后的周报",
              prompt: "用户补充的更具体提示词",
              ownerActorId: "local-user",
              trigger: { type: "cron", expr: "30 10 * * 1,3,5", timezone: "Asia/Shanghai" },
              misfirePolicy: "skip",
            });
            return { approved: true, approvalId: "ap-edited", appliedJobId: saved.jobId };
          }),
        },
        sessionId: "sess-1",
        ownerActorId: "local-user",
      });

      const res = await tool.execute(
        "c-draft",
        {
          action: "create",
          title: "AI 建议标题",
          prompt: "AI 建议提示词",
          trigger: { type: "cron", expr: "0 9 * * 1", timezone: "Asia/Shanghai" },
        },
        signal,
        undefined,
        undefined as never,
      );

      expect(seenDrafts[0]).toMatchObject({
        mode: "create",
        title: "AI 建议标题",
        prompt: "AI 建议提示词",
        targetMode: "new_session",
      });
      expect(res.details?.editedInDialog).toBe(true);
      // Must NOT duplicate or overwrite the user's edited job!
      const allJobs = scheduler.listJobs();
      expect(allJobs).toHaveLength(1);
      expect(allJobs[0]?.title).toBe("用户调整后的周报");
      expect(allJobs[0]?.prompt).toBe("用户补充的更具体提示词");
    } finally {
      db.close();
    }
  });
});
