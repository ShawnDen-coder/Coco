import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Copy,
  MinusCircle,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import type { PlanStep, ToolCallView } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import type { CocoUIAction } from "@/renderers/BlockRegistry";
import { ToolCard } from "@/renderers/ToolCardRegistry";

export const UPDATE_STEPS_TOOL_NAME = "update_steps";
export const REPORT_BLOCKER_TOOL_NAME = "report_blocker";

const COMMAND_TOOLS = new Set(["bash", "powershell", "shell", "terminal", "exec"]);
const READ_TOOLS = new Set(["read"]);
const EDIT_TOOLS = new Set(["edit", "write"]);
const SEARCH_TOOLS = new Set(["grep", "find", "ls", "glob", "resource_read", "capability_search"]);

export interface ToolCategoryCounts {
  commands: number;
  reads: number;
  edits: number;
  searches: number;
  others: number;
}

export function extractLatestPlan(toolCalls?: readonly ToolCallView[]): PlanStep[] | null {
  if (!toolCalls || toolCalls.length === 0) return null;
  for (let i = toolCalls.length - 1; i >= 0; i -= 1) {
    const tool = toolCalls[i];
    if (tool?.toolName === UPDATE_STEPS_TOOL_NAME && tool.steps && tool.steps.length > 0) {
      return tool.steps;
    }
  }
  return null;
}

export function filterVisibleToolCalls(toolCalls?: readonly ToolCallView[]): ToolCallView[] {
  if (!toolCalls || toolCalls.length === 0) return [];
  return toolCalls.filter(
    (tool) =>
      tool.toolName !== UPDATE_STEPS_TOOL_NAME && tool.toolName !== REPORT_BLOCKER_TOOL_NAME,
  );
}

export function countToolCategories(toolCalls: readonly ToolCallView[]): ToolCategoryCounts {
  const counts: ToolCategoryCounts = {
    commands: 0,
    reads: 0,
    edits: 0,
    searches: 0,
    others: 0,
  };
  for (const tool of toolCalls) {
    if (COMMAND_TOOLS.has(tool.toolName)) counts.commands += 1;
    else if (READ_TOOLS.has(tool.toolName)) counts.reads += 1;
    else if (EDIT_TOOLS.has(tool.toolName)) counts.edits += 1;
    else if (SEARCH_TOOLS.has(tool.toolName)) counts.searches += 1;
    else counts.others += 1;
  }
  return counts;
}

export function formatDurationZh(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  if (safe < 1000) return `${safe}ms`;
  const totalSeconds = Math.floor(safe / 1000);
  if (totalSeconds < 10) return `${(safe / 1000).toFixed(1)} 秒`;
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
}

export function formatProcessSummaryText({
  thinking,
  toolCalls,
  durationMs,
  isRunning,
}: {
  thinking?: string;
  toolCalls: readonly ToolCallView[];
  durationMs?: number;
  isRunning?: boolean;
}): string {
  const counts = countToolCategories(toolCalls);
  const parts: string[] = [];

  if (counts.commands > 0) parts.push(`执行了 ${counts.commands} 条命令`);
  if (counts.reads > 0) parts.push(`阅读了 ${counts.reads} 个文件`);
  if (counts.edits > 0) parts.push(`编辑了 ${counts.edits} 个文件`);
  if (counts.searches > 0) parts.push(`检索了 ${counts.searches} 次`);
  if (counts.others > 0) parts.push(`调用了 ${counts.others} 个工具`);

  if (parts.length === 0 && thinking) parts.push("已思考");

  const errorCount = toolCalls.filter((t) => t.status === "error").length;
  if (errorCount > 0) parts.push(`含 ${errorCount} 条失败`);

  const label = parts.join(" · ");
  if (!label) return "";
  if (durationMs !== undefined && durationMs > 0) {
    return `${label}（${isRunning ? "已用时" : "用时"} ${formatDurationZh(durationMs)}）`;
  }
  return label;
}

export function formatPlanCopyText(steps: readonly PlanStep[]): string {
  return steps
    .map((step) => {
      const marker =
        step.status === "done"
          ? "[x]"
          : step.status === "in_progress"
            ? "[~]"
            : step.status === "failed"
              ? "[!]"
              : step.status === "skipped"
                ? "[-]"
                : "[ ]";
      return `${marker} ${step.title}`;
    })
    .join("\n");
}

function ProgressPie({
  ratio,
  size = 15,
  spin = false,
  className,
}: {
  ratio: number;
  size?: number;
  spin?: boolean;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(1, ratio));
  const cx = size / 2;
  const cy = size / 2;
  const ringRadius = size / 2 - 1;
  const pieRadius = Math.max(1, ringRadius - 1.2);
  const angle = clamped * 360;
  const radians = (angle * Math.PI) / 180;
  const endX = cx + pieRadius * Math.sin(radians);
  const endY = cy - pieRadius * Math.cos(radians);
  const largeArc = angle > 180 ? 1 : 0;
  const wedgePath =
    clamped > 0 && clamped < 1
      ? `M ${cx} ${cy} L ${cx} ${cy - pieRadius} A ${pieRadius} ${pieRadius} 0 ${largeArc} 1 ${endX.toFixed(3)} ${endY.toFixed(3)} Z`
      : null;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <circle
        cx={cx}
        cy={cy}
        r={ringRadius}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeOpacity="0.85"
      />
      {clamped >= 1 && <circle cx={cx} cy={cy} r={pieRadius} fill="currentColor" />}
      {wedgePath && (
        <g className={spin ? "coco-progress-spin" : undefined}>
          <path d={wedgePath} fill="currentColor" />
        </g>
      )}
    </svg>
  );
}

function StepStatusIcon({ status }: { status: PlanStep["status"] }) {
  switch (status) {
    case "done":
      return <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />;
    case "in_progress":
      return <ProgressPie ratio={0.42} size={14} spin className="text-progress" />;
    case "failed":
      return <XCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-destructive" />;
    case "skipped":
      return (
        <MinusCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
      );
    default:
      return (
        <Circle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground/55" />
      );
  }
}

export function PlanCard({
  steps,
  defaultOpen = true,
}: {
  steps: readonly PlanStep[];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const doneCount = steps.filter((step) => step.status === "done").length;
  const totalCount = steps.length;
  const allDone = totalCount > 0 && doneCount === totalCount;
  const hasInProgress = steps.some((step) => step.status === "in_progress");
  const hasFailed = steps.some((step) => step.status === "failed");

  return (
    <div
      className="coco-surface-card mb-2.5 overflow-hidden rounded-xl"
      data-ui-kind="plan-card"
      data-ui-owner="builtin"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[38px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors hover:bg-muted/40 cursor-pointer"
      >
        <span className="flex min-w-0 items-center gap-2">
          {allDone ? (
            <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />
          ) : hasFailed ? (
            <XCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-destructive" />
          ) : (
            <ProgressPie
              ratio={
                totalCount > 0
                  ? doneCount > 0
                    ? doneCount / totalCount
                    : hasInProgress
                      ? 0.14
                      : 0
                  : 0
              }
              size={14}
              spin={hasInProgress && doneCount === 0}
              className={hasInProgress || doneCount > 0 ? "text-progress" : "text-muted-foreground"}
            />
          )}
          <span className="text-subheadline font-medium text-foreground">计划</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-footnote text-muted-foreground tabular-nums">
          <span>
            {doneCount}/{totalCount}
          </span>
          {open ? (
            <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {open && (
        <ul className="space-y-2 border-t border-border/60 px-3.5 py-2.5">
          {(() => {
            const seen = new Map<string, number>();
            return steps.map((step) => {
              const count = seen.get(step.title) ?? 0;
              seen.set(step.title, count + 1);
              const stepKey = count === 0 ? step.title : `${step.title}#${count}`;
              return (
                <li
                  key={stepKey}
                  data-step-status={step.status}
                  className="flex items-start gap-2.5 text-subheadline leading-row"
                >
                  <span className="mt-[2px] flex shrink-0">
                    <StepStatusIcon status={step.status} />
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 break-words",
                      step.status === "in_progress"
                        ? "font-semibold text-foreground"
                        : step.status === "failed"
                          ? "font-medium text-destructive"
                          : step.status === "done"
                            ? "text-muted-foreground"
                            : step.status === "skipped"
                              ? "text-muted-foreground/75 line-through"
                              : "text-foreground/85",
                    )}
                  >
                    {step.title}
                  </span>
                </li>
              );
            });
          })()}
        </ul>
      )}
    </div>
  );
}

export function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-2 overflow-hidden rounded-lg border border-border/60 bg-muted/25 text-footnote">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[32px] w-full items-center gap-1.5 px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
      >
        {open ? (
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        )}
        <span>思考过程</span>
      </button>
      {open && (
        <pre
          data-text-selectable
          className="max-h-48 overflow-auto whitespace-pre-wrap border-t border-border/70 px-3 py-2.5 font-mono text-caption leading-relaxed text-muted-foreground"
        >
          {text}
        </pre>
      )}
    </div>
  );
}

function useElapsedMs(startedAt: string | null | undefined, active: boolean): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  const fallbackStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      fallbackStartRef.current = null;
      return;
    }
    if (!startedAt && fallbackStartRef.current === null) {
      fallbackStartRef.current = Date.now();
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, startedAt]);

  if (!active) return undefined;
  const parsed = startedAt ? Date.parse(startedAt) : Number.NaN;
  const origin = Number.isFinite(parsed) ? parsed : fallbackStartRef.current;
  if (origin === null) return undefined;
  return Math.max(0, now - origin);
}

/**
 * Folded summary row for both live and completed turns: groups tool calls by
 * category (commands/reads/edits/searches/other), tracks live elapsed time, and
 * lets users inspect individual tool cards or copy the summary on demand.
 */
export function TurnProcessSummary({
  thinking,
  toolCalls,
  planSteps,
  isRunning = false,
  startedAt,
  statusLabel,
  onAction,
}: {
  thinking?: string;
  toolCalls?: readonly ToolCallView[];
  planSteps?: readonly PlanStep[] | null;
  isRunning?: boolean;
  startedAt?: string | null;
  statusLabel?: string;
  onAction: (action: CocoUIAction) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const tools = filterVisibleToolCalls(toolCalls);
  const hasError = tools.some((t) => t.status === "error");
  const liveElapsedMs = useElapsedMs(startedAt, isRunning);
  const totalMs = isRunning
    ? liveElapsedMs
    : tools.reduce((acc, t) => acc + (t.durationMs ?? 0), 0);

  const summaryText = formatProcessSummaryText({
    thinking,
    toolCalls: tools,
    durationMs: totalMs,
    isRunning,
  });

  const handleCopy = () => {
    const sections: string[] = [];
    if (planSteps && planSteps.length > 0) {
      sections.push(`计划\n${formatPlanCopyText(planSteps)}`);
    }
    if (summaryText) sections.push(summaryText);
    const payload = sections.join("\n\n");
    if (!payload) return;

    void Promise.resolve()
      .then(() => {
        if (!navigator.clipboard?.writeText) {
          throw new Error("Clipboard API unavailable");
        }
        return navigator.clipboard.writeText(payload);
      })
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  if (!isRunning && !summaryText) return null;

  return (
    <div
      className="group/summary mb-1.5 min-w-0"
      data-ui-kind="turn-process-summary"
      data-ui-owner="builtin"
    >
      {isRunning && statusLabel && (
        <div className="mb-1 flex items-center gap-2 text-footnote text-muted-foreground">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indicator animate-pulse" />
          <span>{statusLabel}</span>
        </div>
      )}

      {summaryText && (
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className={cn(
              "inline-flex min-h-[24px] max-w-full items-center gap-1.5 rounded-md py-0.5 pr-1.5 text-left text-footnote transition-colors cursor-pointer",
              hasError
                ? "text-destructive hover:bg-destructive/10"
                : "text-muted-foreground/85 hover:bg-muted/50 hover:text-foreground",
            )}
          >
            {expanded ? (
              <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronRight aria-hidden="true" className="h-3 w-3 shrink-0" />
            )}
            <span className="min-w-0 break-words tabular-nums">{summaryText}</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? "已复制执行摘要" : "复制执行摘要"}
            title={copied ? "已复制" : "复制摘要"}
            className={cn(
              "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/75 transition-opacity hover:bg-muted/60 hover:text-foreground cursor-pointer",
              copied
                ? "opacity-100"
                : "opacity-0 group-hover/summary:opacity-100 group-focus-within/summary:opacity-100 [@media(hover:none)]:opacity-100",
            )}
          >
            {copied ? (
              <Check aria-hidden="true" className="h-3 w-3 text-success" />
            ) : (
              <Copy aria-hidden="true" className="h-3 w-3" />
            )}
          </button>
        </div>
      )}

      {expanded && (thinking || tools.length > 0) && (
        <div className="mt-2 space-y-1.5 border-l border-border/80 pl-3">
          {thinking && <ThinkingBlock text={thinking} />}
          {tools.map((tool) => (
            <ToolCard key={tool.toolCallId} tool={tool} onAction={onAction} />
          ))}
        </div>
      )}
    </div>
  );
}
