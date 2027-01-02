import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  countToolCategories,
  extractLatestPlan,
  filterVisibleToolCalls,
  formatDurationZh,
  formatPlanCopyText,
  formatProcessSummaryText,
  PlanCard,
  TurnProcessSummary,
  UPDATE_STEPS_TOOL_NAME,
} from "../renderer/components/chat/TurnActivity";
import { initialCocoState, reduceCocoEvent } from "../renderer/hooks/coco-state";
import type { PlanStep, ToolCallView } from "../renderer/lib/orpc";

function makeTool(overrides: Partial<ToolCallView> = {}): ToolCallView {
  return {
    toolCallId: "tc-1",
    toolName: "read",
    argsSummary: "file.ts",
    output: "ok",
    status: "completed",
    durationMs: 100,
    ...overrides,
  };
}

describe("TurnActivity helpers", () => {
  it("extracts the latest non-empty plan without flickering during in-flight updates", () => {
    const first: PlanStep[] = [
      { title: "Step A", status: "in_progress" },
      { title: "Step B", status: "pending" },
    ];
    const second: PlanStep[] = [
      { title: "Step A", status: "done" },
      { title: "Step B", status: "in_progress" },
    ];
    const tools: ToolCallView[] = [
      makeTool({ toolCallId: "p1", toolName: UPDATE_STEPS_TOOL_NAME, steps: first }),
      makeTool({ toolCallId: "r1", toolName: "read" }),
      makeTool({ toolCallId: "p2", toolName: UPDATE_STEPS_TOOL_NAME, steps: second }),
      makeTool({ toolCallId: "p3", toolName: UPDATE_STEPS_TOOL_NAME, status: "running" }),
    ];

    expect(extractLatestPlan(tools)).toEqual(second);
    expect(filterVisibleToolCalls(tools).map((t) => t.toolCallId)).toEqual(["r1"]);
  });

  it("categorizes tool calls and formats Chinese duration summaries", () => {
    const tools: ToolCallView[] = [
      makeTool({ toolCallId: "c1", toolName: "bash" }),
      ...Array.from({ length: 28 }, (_, i) => makeTool({ toolCallId: `r${i}`, toolName: "read" })),
      ...Array.from({ length: 6 }, (_, i) =>
        makeTool({ toolCallId: `e${i}`, toolName: i % 2 === 0 ? "edit" : "write" }),
      ),
    ];

    expect(countToolCategories(tools)).toEqual({
      commands: 1,
      reads: 28,
      edits: 6,
      searches: 0,
      others: 0,
    });
    expect(formatDurationZh(420)).toBe("420ms");
    expect(formatDurationZh(3_240)).toBe("3.2 秒");
    expect(formatDurationZh(18_000)).toBe("18 秒");
    expect(formatDurationZh(120_000)).toBe("2 分钟");
    expect(formatDurationZh(109_000)).toBe("1 分 49 秒");
    expect(
      formatProcessSummaryText({
        toolCalls: tools,
        durationMs: 109_000,
      }),
    ).toBe("执行了 1 条命令 · 阅读了 28 个文件 · 编辑了 6 个文件（用时 1 分 49 秒）");
    expect(
      formatProcessSummaryText({
        thinking: "reasoning",
        toolCalls: [],
        durationMs: 2_500,
        isRunning: true,
      }),
    ).toBe("已思考（已用时 2.5 秒）");
    expect(
      formatProcessSummaryText({
        toolCalls: [
          makeTool({ toolCallId: "b1", toolName: "bash", status: "completed" }),
          makeTool({ toolCallId: "b2", toolName: "bash", status: "error" }),
        ],
        durationMs: 3_000,
      }),
    ).toBe("执行了 2 条命令 · 含 1 条失败（用时 3.0 秒）");
  });

  it("formats copyable checklist text", () => {
    const steps: PlanStep[] = [
      { title: "Done step", status: "done" },
      { title: "Current step", status: "in_progress" },
      { title: "Todo step", status: "pending" },
      { title: "Failed step", status: "failed" },
      { title: "Skipped step", status: "skipped" },
    ];
    expect(formatPlanCopyText(steps)).toBe(
      "[x] Done step\n[~] Current step\n[ ] Todo step\n[!] Failed step\n[-] Skipped step",
    );
  });
});

describe("PlanCard and TurnProcessSummary rendering", () => {
  const steps: PlanStep[] = [
    { title: "Inspect runtime and schedule UI files", status: "done" },
    { title: "Add scheduler delete and upsert RPCs", status: "in_progress" },
    { title: "Run checks and verify visually", status: "pending" },
  ];

  it("renders PlanCard expanded with filled pie progress, count, and distinct step states", () => {
    const html = renderToStaticMarkup(createElement(PlanCard, { steps, defaultOpen: true }));
    expect(html).toContain('data-ui-kind="plan-card"');
    expect(html).toContain("计划");
    expect(html).toContain("1/3");
    expect(html).toContain("Inspect runtime and schedule UI files");
    expect(html).toContain("Add scheduler delete and upsert RPCs");
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-step-status="done"');
    expect(html).toContain('data-step-status="in_progress"');
    expect(html).toContain('data-step-status="pending"');
    expect(html).toContain("text-progress");
    expect(html).toContain("coco-progress-spin");
    expect(html).toContain("font-semibold text-foreground");
    expect(html).toContain("text-foreground/85");
  });

  it("renders PlanCard collapsed when defaultOpen is false", () => {
    const html = renderToStaticMarkup(createElement(PlanCard, { steps, defaultOpen: false }));
    expect(html).toContain("1/3");
    expect(html).not.toContain("Inspect runtime and schedule UI files");
    expect(html).toContain('aria-expanded="false"');
  });

  it("renders TurnProcessSummary with categorized counts, status label, and copy control", () => {
    const html = renderToStaticMarkup(
      createElement(TurnProcessSummary, {
        toolCalls: [
          makeTool({ toolCallId: "c1", toolName: "bash", durationMs: 500 }),
          makeTool({ toolCallId: "r1", toolName: "read", durationMs: 1_500 }),
          makeTool({ toolCallId: "p1", toolName: UPDATE_STEPS_TOOL_NAME, steps, durationMs: 10 }),
        ],
        planSteps: steps,
        isRunning: true,
        statusLabel: "工作中",
        onAction: () => {},
      }),
    );
    expect(html).toContain("工作中");
    expect(html).toContain("执行了 1 条命令 · 阅读了 1 个文件");
    expect(html).toContain('aria-label="复制执行摘要"');
  });
});

describe("reduceCocoEvent plan steps and turn start timestamp", () => {
  it("tracks activeTurnStartedAt and attaches steps from tool_end", () => {
    const startedAt = "2027-01-02T05:00:00.000Z";
    const steps: PlanStep[] = [
      { title: "One", status: "done" },
      { title: "Two", status: "in_progress" },
    ];
    let state = { ...initialCocoState, sessionId: "s-plan" };
    state = reduceCocoEvent(state, { seq: 1, ts: startedAt, type: "turn_start", turnId: "t-1" });
    expect(state.activeTurnStartedAt).toBe(startedAt);

    state = reduceCocoEvent(state, {
      seq: 2,
      ts: startedAt,
      type: "tool_start",
      turnId: "t-1",
      toolCallId: "tc-p",
      toolName: UPDATE_STEPS_TOOL_NAME,
      argsSummary: "{}",
    });
    state = reduceCocoEvent(state, {
      seq: 3,
      ts: startedAt,
      type: "tool_end",
      turnId: "t-1",
      toolCallId: "tc-p",
      isError: false,
      resultSummary: "Updated plan (1/2 done, 1 in progress).",
      steps,
    });
    expect(state.activeTools[0]?.steps).toEqual(steps);

    state = reduceCocoEvent(state, {
      seq: 4,
      ts: startedAt,
      type: "turn_end",
      turnId: "t-1",
      stopReason: "completed",
    });
    expect(state.activeTurnStartedAt).toBeNull();
    expect(state.messages[0]?.toolCalls?.[0]?.steps).toEqual(steps);
  });
});
