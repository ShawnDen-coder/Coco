import {
  ChevronDown,
  ChevronRight,
  Database,
  FileEdit,
  FilePlus2,
  FileText,
  ShieldAlert,
  Terminal,
  Wrench,
} from "lucide-react";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { ApprovalRecord, ToolCallView } from "@/lib/orpc";

export type ToolCardRenderer = (props: { tool: ToolCallView }) => ReactNode;

interface ToolCardEntry {
  renderer: ToolCardRenderer;
  ownerId?: string;
}

const toolCardRegistry = new Map<string, ToolCardEntry>();
const toolCardListeners = new Set<() => void>();
let toolCardRegistryVersion = 0;

function notifyToolCardListeners() {
  toolCardRegistryVersion += 1;
  for (const listener of toolCardListeners) listener();
}

export function registerToolCardRenderer(
  toolName: string,
  renderer: ToolCardRenderer,
  options?: { ownerId?: string },
): void {
  toolCardRegistry.set(toolName, { renderer, ownerId: options?.ownerId });
  notifyToolCardListeners();
}

export function unregisterToolCardRenderer(toolName: string): boolean {
  const removed = toolCardRegistry.delete(toolName);
  if (removed) notifyToolCardListeners();
  return removed;
}

export function unregisterToolCardsByOwner(ownerId: string): number {
  let count = 0;
  for (const [toolName, entry] of toolCardRegistry.entries()) {
    if (entry.ownerId === ownerId) {
      toolCardRegistry.delete(toolName);
      count += 1;
    }
  }
  if (count > 0) notifyToolCardListeners();
  return count;
}

export function getToolCardRenderer(toolName: string): ToolCardRenderer | undefined {
  return toolCardRegistry.get(toolName)?.renderer;
}

export function subscribeToolCardRegistry(listener: () => void): () => void {
  toolCardListeners.add(listener);
  return () => toolCardListeners.delete(listener);
}

export function getToolCardRegistryVersion(): number {
  return toolCardRegistryVersion;
}

const toolIcons: Record<string, typeof Terminal> = {
  bash: Terminal,
  powershell: Terminal,
  read: FileText,
  edit: FileEdit,
  write: FilePlus2,
};

const outcomeBadge: Record<
  NonNullable<ToolCallView["outcome"]>,
  { label: string; tone: "success" | "warning" | "danger" }
> = {
  confirmed: { label: "已确认", tone: "success" },
  rejected: { label: "已拒绝", tone: "danger" },
  unknown: { label: "待核实", tone: "warning" },
};

export function ToolCard({ tool }: { tool: ToolCallView }) {
  useSyncExternalStore(subscribeToolCardRegistry, getToolCardRegistryVersion);
  const CustomRenderer = getToolCardRenderer(tool.toolName);
  if (CustomRenderer) {
    return <>{CustomRenderer({ tool })}</>;
  }

  return <DefaultToolCard tool={tool} />;
}

function DefaultToolCard({ tool }: { tool: ToolCallView }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = toolIcons[tool.toolName] ?? Wrench;

  const statusTone =
    tool.status === "running" ? "info" : tool.status === "error" ? "danger" : "success";
  const statusLabel =
    tool.status === "running" ? "执行中" : tool.status === "error" ? "失败" : "完成";
  const outcomeInfo = tool.outcome ? outcomeBadge[tool.outcome] : undefined;

  return (
    <div className="coco-surface-card my-2 overflow-hidden rounded-xl text-[13px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/60 cursor-pointer"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="font-mono font-medium">{tool.toolName}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
          {tool.argsSummary}
        </span>
        {tool.dataRef && (
          <span
            title={`dataRef: ${tool.dataRef}${tool.hasMore ? " (has more)" : ""}`}
            className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
          >
            <Database className="h-2.5 w-2.5" />
            {tool.hasMore ? "快照+" : "快照"}
          </span>
        )}
        {outcomeInfo && <Badge tone={outcomeInfo.tone}>{outcomeInfo.label}</Badge>}
        {tool.durationMs !== undefined && (
          <span className="shrink-0 text-[11px] text-muted-foreground">{tool.durationMs}ms</span>
        )}
        <Badge tone={statusTone}>{statusLabel}</Badge>
      </button>

      {expanded && (
        <div
          data-text-selectable
          className="space-y-2 border-t border-border/70 bg-muted/25 p-3 font-mono text-[12px]"
        >
          {tool.recoveryHint && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 font-sans text-[11px] text-amber-700 dark:text-amber-300">
              {tool.recoveryHint}
            </div>
          )}
          {tool.dataRef && (
            <div className="text-[11px] text-muted-foreground">
              dataRef: <span className="text-foreground">{tool.dataRef}</span>
              {tool.hasMore ? "（支持分页读取）" : ""}
            </div>
          )}
          {tool.argsSummary && (
            <div>
              <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                Input
              </div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">
                {tool.argsSummary}
              </pre>
            </div>
          )}
          {tool.output && (
            <div>
              <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                Output
              </div>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all">
                {tool.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ApprovalCard({
  approval,
  onDecision,
}: {
  approval: ApprovalRecord;
  onDecision: (approvalId: string, decision: "approve" | "deny") => Promise<void> | void;
}) {
  const [submitting, setSubmitting] = useState(false);

  const handle = async (decision: "approve" | "deny") => {
    setSubmitting(true);
    try {
      await onDecision(approval.approvalId, decision);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="my-2.5 border-amber-500/35 bg-amber-500/10 p-4">
      <div className="mb-2 flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
        <span className="text-sm font-medium">需要人工审批：{approval.toolName}</span>
        <Badge tone={approval.riskLevel === "high" ? "danger" : "warning"}>
          {approval.riskLevel === "high" ? "高风险" : "敏感操作"}
        </Badge>
      </div>
      <pre
        data-text-selectable
        className="mb-3 max-h-40 overflow-auto rounded-lg border border-border bg-background/70 p-2.5 font-mono text-xs whitespace-pre-wrap break-all"
      >
        {approval.preview}
      </pre>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">
          超时自动拒绝：{new Date(approval.expiresAt).toLocaleTimeString()}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={submitting}
            onClick={() => void handle("deny")}
          >
            拒绝
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={submitting}
            onClick={() => void handle("approve")}
          >
            允许执行
          </Button>
        </div>
      </div>
    </Card>
  );
}
