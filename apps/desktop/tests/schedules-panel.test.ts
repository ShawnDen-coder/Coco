// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SchedulesPanel } from "@/components/panels/SchedulesPanel";
import { ScheduleDialog } from "@/components/panels/schedules/ScheduleDialog";
import {
  buildNextRunPreview,
  createInitialFormState,
  formToTrigger,
} from "@/components/panels/schedules/schedule-form-helpers";
import type { JobRunSummaryDto, JobSummaryDto, ModelInfo, SessionSummary } from "@/lib/orpc";

const mocks = vi.hoisted(() => ({
  listJobs: vi.fn(),
  listRuns: vi.fn(),
  upsertJob: vi.fn(),
  deleteJob: vi.fn(),
  setEnabled: vi.fn(),
  triggerManual: vi.fn(),
  listSessions: vi.fn(),
  listModels: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  orpc: {
    scheduler: {
      listJobs: mocks.listJobs,
      listRuns: mocks.listRuns,
      upsertJob: mocks.upsertJob,
      deleteJob: mocks.deleteJob,
      setEnabled: mocks.setEnabled,
      triggerManual: mocks.triggerManual,
    },
    session: {
      list: mocks.listSessions,
    },
    model: {
      list: mocks.listModels,
    },
  },
}));

const sampleSessions: SessionSummary[] = [
  {
    sessionId: "sess-pr",
    title: "开源 PR 巡检记录",
    createdAt: "2027-01-01T01:00:00.000Z",
    updatedAt: "2027-01-02T01:00:00.000Z",
    messageCount: 6,
    status: "idle",
    archived: false,
    pinned: false,
    unread: false,
  },
];

const sampleModels: ModelInfo[] = [
  {
    provider: "openai",
    providerName: "OpenAI",
    modelId: "gpt-4.1",
    label: "GPT-4.1",
    configured: true,
    supportsThinking: true,
    thinkingLevels: ["low", "medium", "high"],
    connectionId: "conn-openai",
    billing: "usage",
  },
];

const sampleJobs: JobSummaryDto[] = [
  {
    jobId: "job-pr-review",
    title: "开源 PR 巡检（周一三五）",
    prompt: "汇总最近高性价比 PR 并列出风险点",
    model: {
      provider: "openai",
      modelId: "gpt-4.1",
      connectionId: "conn-openai",
      thinkingLevel: "high",
    },
    targetMode: "new_session",
    targetSessionId: null,
    ownerActorId: "alice",
    trigger: { type: "cron", expr: "0 9 * * 1,3,5", timezone: "Asia/Shanghai" },
    misfirePolicy: "coalesce",
    enabled: true,
    staleAfterMs: 3_600_000,
    nextRunAt: "2027-01-04T01:00:00.000Z",
    lastSuccessAt: "2027-01-02T01:00:00.000Z",
    consecutiveFailures: 0,
    isStale: false,
    updatedAt: "2027-01-02T01:00:00.000Z",
  },
  {
    jobId: "job-nightly-audit",
    title: "每日工作摘要",
    prompt: "整理今天的会议与待办事项",
    model: null,
    targetMode: "existing_session",
    targetSessionId: "sess-pr",
    ownerActorId: "bob",
    trigger: { type: "interval", everyMs: 3_600_000 },
    misfirePolicy: "skip",
    enabled: false,
    staleAfterMs: 3_600_000,
    nextRunAt: null,
    lastSuccessAt: null,
    consecutiveFailures: 2,
    isStale: true,
    updatedAt: "2027-01-02T00:00:00.000Z",
  },
  {
    jobId: "job-manual-cleanup",
    title: "手动资料整理",
    prompt: "按主题整理最近保存的文档",
    model: null,
    targetMode: "new_session",
    targetSessionId: null,
    ownerActorId: "admin",
    trigger: { type: "manual" },
    misfirePolicy: "skip",
    enabled: false,
    staleAfterMs: 3_600_000,
    nextRunAt: null,
    lastSuccessAt: "2027-01-01T01:00:00.000Z",
    consecutiveFailures: 0,
    isStale: false,
    updatedAt: "2027-01-01T01:00:00.000Z",
  },
];

const sampleRuns: JobRunSummaryDto[] = [
  {
    runId: "run-failed-1",
    jobId: "job-pr-review",
    sessionId: "sess-pr",
    scheduledFor: "2027-01-02T00:45:00.000Z",
    triggerSource: "schedule",
    status: "failed",
    leaseOwner: null,
    leaseExpiresAt: null,
    fencingToken: 3,
    errorMessage: "HTTP 502 upstream timeout",
    startedAt: "2027-01-02T00:45:00.000Z",
    finishedAt: "2027-01-02T00:45:12.000Z",
  },
  {
    runId: "run-unknown-1",
    jobId: "job-nightly-audit",
    sessionId: "sess-pr",
    scheduledFor: "manual:2027-01-02T00:30:00.000Z:abcd",
    triggerSource: "manual",
    status: "interrupted_unknown",
    leaseOwner: "worker-1",
    leaseExpiresAt: "2027-01-02T00:31:00.000Z",
    fencingToken: 7,
    errorMessage: "应用重启导致运行中断",
    startedAt: "2027-01-02T00:30:00.000Z",
    finishedAt: "2027-01-02T00:32:00.000Z",
  },
  {
    runId: "run-ok-1",
    jobId: "job-pr-review",
    sessionId: "sess-pr",
    scheduledFor: "2027-01-02T01:00:00.000Z",
    triggerSource: "schedule",
    status: "succeeded",
    leaseOwner: null,
    leaseExpiresAt: null,
    fencingToken: 1,
    errorMessage: null,
    startedAt: "2027-01-02T01:00:00.000Z",
    finishedAt: "2027-01-02T01:00:02.500Z",
  },
];

describe("SchedulesPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listJobs.mockResolvedValue(sampleJobs);
    mocks.listSessions.mockResolvedValue(sampleSessions);
    mocks.listModels.mockResolvedValue(sampleModels);
    mocks.listRuns.mockImplementation(async (input?: { jobId?: string }) => {
      if (input?.jobId) return sampleRuns.filter((r) => r.jobId === input.jobId);
      return sampleRuns;
    });
    mocks.upsertJob.mockResolvedValue(sampleJobs[0]);
    mocks.deleteJob.mockResolvedValue({ jobId: "job-pr-review", deleted: true });
    mocks.setEnabled.mockResolvedValue({ ...sampleJobs[0], enabled: false });
    mocks.triggerManual.mockResolvedValue(sampleRuns[2]);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders empty state when no jobs exist", async () => {
    mocks.listJobs.mockResolvedValue([]);
    mocks.listRuns.mockResolvedValue([]);
    render(h(SchedulesPanel));
    expect(await screen.findByText("暂无定时任务")).toBeTruthy();
  });

  it("renders error recovery state instead of empty state when initial load fails", async () => {
    mocks.listJobs.mockRejectedValueOnce(new Error("runtime offline"));
    render(h(SchedulesPanel));
    expect(await screen.findByText("加载失败")).toBeTruthy();
    expect(screen.queryByText("暂无定时任务")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("开源 PR 巡检（周一三五）")).toBeTruthy();
  });

  it("renders Lody flat table with friendly title, dedicated next-run column, and inline switch", async () => {
    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels }));
    await screen.findByText("开源 PR 巡检（周一三五）");

    expect(screen.getByRole("combobox", { name: "按所属者筛选" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "按状态筛选" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "排序方式" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "按扩展筛选" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "下次运行" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "启用" })).toBeTruthy();

    fireEvent.click(screen.getByRole("switch", { name: "暂停 开源 PR 巡检（周一三五）" }));
    await waitFor(() => {
      expect(mocks.setEnabled).toHaveBeenCalledWith({ jobId: "job-pr-review", enabled: false });
    });
  });

  it("opens Lody schedule dialog with prompt composer, model pill, runs tab, and more-menu actions", async () => {
    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels }));
    await screen.findByText("开源 PR 巡检（周一三五）");

    fireEvent.click(screen.getByRole("button", { name: "打开任务 开源 PR 巡检（周一三五）" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("tab", { name: "设置" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect((within(dialog).getByLabelText("提示词") as HTMLTextAreaElement).value).toBe(
      "汇总最近高性价比 PR 并列出风险点",
    );
    expect(within(dialog).getByRole("button", { name: "选择模型" }).textContent).toContain(
      "GPT-4.1 · high",
    );

    fireEvent.click(within(dialog).getByRole("tab", { name: "运行记录" }));
    await waitFor(() => {
      expect(mocks.listRuns).toHaveBeenCalledWith({ jobId: "job-pr-review", limit: 50 });
    });
    expect(await within(dialog).findByText("共 2 条运行记录")).toBeTruthy();
    expect(within(dialog).getByText("HTTP 502 upstream timeout")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("switch", { name: "暂停定时任务" }));
    await waitFor(() => {
      expect(mocks.setEnabled).toHaveBeenCalledWith({ jobId: "job-pr-review", enabled: false });
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "更多操作" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "立即运行" }));
    await waitFor(() => {
      expect(mocks.triggerManual).toHaveBeenCalledWith({ jobId: "job-pr-review" });
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "更多操作" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除" }));
    expect(await screen.findByText("删除“开源 PR 巡检（周一三五）”？")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => {
      expect(mocks.deleteJob).toHaveBeenCalledWith({ jobId: "job-pr-review" });
    });
  });

  it("creates a prompt schedule job without manual IDs and preserves values on save error", async () => {
    mocks.upsertJob.mockRejectedValueOnce(new Error("save failed"));
    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels }));
    await screen.findByText("开源 PR 巡检（周一三五）");

    fireEvent.click(screen.getByRole("button", { name: "新建定时任务" }));
    const dialog = await screen.findByRole("dialog");

    const titleInput = within(dialog).getByLabelText("任务标题");
    const promptInput = within(dialog).getByLabelText("提示词");
    fireEvent.change(titleInput, { target: { value: "早间简报" } });
    fireEvent.change(promptInput, { target: { value: "总结昨日提交和待办" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存定时任务" }));

    await waitFor(() => {
      expect(within(dialog).getByText("save failed")).toBeTruthy();
    });
    expect((promptInput as HTMLTextAreaElement).value).toBe("总结昨日提交和待办");

    fireEvent.click(within(dialog).getByRole("button", { name: "保存定时任务" }));
    await waitFor(() => {
      expect(mocks.upsertJob).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: "早间简报",
          prompt: "总结昨日提交和待办",
          model: null,
          targetMode: "new_session",
          targetSessionId: null,
          trigger: expect.objectContaining({ type: "cron", expr: "0 9 * * 1,3,5" }),
          misfirePolicy: "skip",
          enabled: true,
        }),
      );
    });
  });

  it("guards interrupted_unknown reruns and lets users jump straight to the linked session", async () => {
    const onOpenSession = vi.fn();
    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels, onOpenSession }));
    await screen.findByText("开源 PR 巡检（周一三五）");

    fireEvent.click(screen.getByRole("tab", { name: /^运行记录/ }));
    fireEvent.click(await screen.findByRole("tab", { name: /中断待核验/ }));
    expect(screen.queryByRole("tab", { name: /待审批/ })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "查看 run-unknown-1 详情" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("写入中断，请先核验目标状态后再决定是否重跑。")).toBeTruthy();
    expect(within(dialog).queryByText("Fencing")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "租约详情" }));
    expect(within(dialog).getByText("Fencing")).toBeTruthy();
    expect(within(dialog).getByText("worker-1")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "打开对话" }));
    expect(onOpenSession).toHaveBeenCalledWith("sess-pr");
  });

  it("keeps run detail dialog open and shows error inline when rerun fails", async () => {
    mocks.triggerManual.mockRejectedValueOnce(new Error("permission denied"));
    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels }));
    await screen.findByText("开源 PR 巡检（周一三五）");

    fireEvent.click(screen.getByRole("tab", { name: /^运行记录/ }));
    fireEvent.click(await screen.findByRole("button", { name: "查看 run-failed-1 详情" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("HTTP 502 upstream timeout")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "重跑" }));

    await waitFor(() => {
      expect(within(screen.getByRole("dialog")).getByText("permission denied")).toBeTruthy();
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("converts weekly cron expressions and builds Lody preview labels accurately", () => {
    const form = createInitialFormState({
      ...sampleJobs[0],
      trigger: { type: "cron", expr: "0 9 * * 1-5", timezone: "Asia/Shanghai" },
    });
    expect(form.repeatMode).toBe("weekly");
    expect(form.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(form.timeOfDay).toBe("09:00");

    const converted = formToTrigger({ ...form, weekdays: [1, 3, 5] });
    expect(converted).toEqual({
      ok: true,
      trigger: { type: "cron", expr: "0 9 * * 1,3,5", timezone: "Asia/Shanghai" },
    });

    const preview = buildNextRunPreview({ ...form, weekdays: [1, 3, 5] });
    expect(preview?.summary).toBe("周一 09:00 · 周三 09:00 · 周五 09:00");
    expect(preview?.note).toBe("Asia/Shanghai");
  });

  it("supports header search with filter reset and arrow-key tab navigation", async () => {
    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels }));
    await screen.findByText("开源 PR 巡检（周一三五）");

    fireEvent.change(screen.getByLabelText("筛选任务"), { target: { value: "does-not-exist" } });
    expect(await screen.findByText("无匹配任务")).toBeTruthy();

    const [clearBtn] = screen.getAllByRole("button", { name: "清除筛选" });
    if (!clearBtn) throw new Error("Expected clear filter button");
    fireEvent.click(clearBtn);
    expect(await screen.findByText("开源 PR 巡检（周一三五）")).toBeTruthy();

    const jobsTab = screen.getByRole("tab", { name: /^任务/ });
    jobsTab.focus();
    fireEvent.keyDown(jobsTab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /^运行记录/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("omits stale badge, uses icon-only create button, and removes live polling toggle", async () => {
    mocks.listJobs.mockResolvedValue([
      {
        ...sampleJobs[0],
        isStale: true,
        consecutiveFailures: 0,
        lastSuccessAt: null,
      },
    ]);
    mocks.listRuns.mockResolvedValue([]);
    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels }));
    await screen.findByText("开源 PR 巡检（周一三五）");

    expect(screen.queryByText("超期")).toBeNull();
    expect(screen.queryByRole("button", { name: /实时刷新/ })).toBeNull();
    const createBtn = screen.getByRole("button", { name: "新建定时任务" });
    expect(createBtn.textContent?.trim()).toBe("");
  });

  it("opens ScheduleDialog prefilled from a chat scheduleDraft without tabs or more-menu", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      h(ScheduleDialog, {
        open: true,
        mode: "create",
        job: null,
        draft: {
          mode: "create",
          title: "每周 OpenSandbox Issue 摘要",
          prompt: "汇总上周新增 issues 并输出摘要",
          model: null,
          targetMode: "new_session",
          targetSessionId: null,
          trigger: { type: "cron", expr: "0 9 * * 1", timezone: "Asia/Shanghai" },
          enabled: true,
        },
        sessions: sampleSessions,
        models: sampleModels,
        runs: [],
        loadingRuns: false,
        loadFailed: false,
        busyId: null,
        nowMs: Date.parse("2027-01-02T05:00:00.000Z"),
        onClose: vi.fn(),
        onSave,
        onToggleEnabled: vi.fn().mockResolvedValue(undefined),
        onTrigger: vi.fn().mockResolvedValue(false),
        onDelete: vi.fn().mockResolvedValue(undefined),
        onOpenRun: vi.fn(),
        onRetryRuns: vi.fn(),
      }),
    );

    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("任务标题") as HTMLInputElement).value).toBe(
      "每周 OpenSandbox Issue 摘要",
    );
    expect((within(dialog).getByLabelText("提示词") as HTMLTextAreaElement).value).toBe(
      "汇总上周新增 issues 并输出摘要",
    );
    expect(within(dialog).getByRole("button", { name: "周一" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(within(dialog).queryByRole("tab", { name: "运行记录" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "更多操作" })).toBeNull();

    // User toggles Wednesday as well and saves
    fireEvent.click(within(dialog).getByRole("button", { name: "周三" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存定时任务" }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "每周 OpenSandbox Issue 摘要",
          prompt: "汇总上周新增 issues 并输出摘要",
          trigger: { type: "cron", expr: "0 9 * * 1,3", timezone: "Asia/Shanghai" },
        }),
      );
    });
  });

  it("paginates job lists larger than 10 items and resets to page 1 on filter changes", async () => {
    const manyJobs: JobSummaryDto[] = Array.from({ length: 12 }, (_, idx) => ({
      ...sampleJobs[0],
      jobId: `job-${idx + 1}`,
      title: `定时巡检任务 ${String(idx + 1).padStart(2, "0")}`,
      nextRunAt: new Date(Date.parse("2027-01-03T01:00:00.000Z") + idx * 3_600_000).toISOString(),
    }));
    mocks.listJobs.mockResolvedValue(manyJobs);
    mocks.listRuns.mockResolvedValue([]);

    render(h(SchedulesPanel, { sessions: sampleSessions, models: sampleModels }));
    expect(await screen.findByText("定时巡检任务 01")).toBeTruthy();
    expect(screen.queryByText("定时巡检任务 11")).toBeNull();

    const nav = screen.getByRole("navigation", { name: "定时任务分页" });
    expect(within(nav).getByText("1–10 / 12")).toBeTruthy();
    expect(
      (within(nav).getByRole("button", { name: "上一页" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(within(nav).getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("定时巡检任务 11")).toBeTruthy();
    expect(screen.queryByText("定时巡检任务 01")).toBeNull();
    expect(within(nav).getByText("11–12 / 12")).toBeTruthy();
    expect(
      (within(nav).getByRole("button", { name: "下一页" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    // Search resets back to page 1 cleanly
    fireEvent.change(screen.getByLabelText("筛选任务"), { target: { value: "01" } });
    expect(await screen.findByText("定时巡检任务 01")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "定时任务分页" })).toBeNull();
  });
});
