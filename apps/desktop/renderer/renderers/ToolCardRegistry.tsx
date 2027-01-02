import type { ResponseLayout } from "@coco/plugin-sdk/renderer";
import {
  ChevronDown,
  ChevronRight,
  Database,
  FileEdit,
  FilePlus2,
  FileText,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Wrench,
} from "lucide-react";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { ApprovalRecord, ToolCallView } from "@/lib/orpc";
import { createOwnerMapRegistry } from "@/lib/owner-registry";
import type { CocoUIAction } from "./block-types";
import {
  asRecordArray,
  BarChartView,
  DataTableView,
  DiffListView,
  formatCell,
  KvListView,
  RecoveryCardView,
  SnapshotStatusNotice,
  useDataSnapshot,
} from "./data-views";
import { RenderBoundary } from "./RenderBoundary";

export function resolveStatusBadgeTone(
  statusText: string,
): "success" | "warning" | "danger" | "info" {
  const s = statusText.trim().toLowerCase();
  if (/失败|报错|异常|告警中|已拒绝|error|failed|rejected|blocked|critical/.test(s)) {
    return "danger";
  }
  if (
    /待确认|待核实|警告|超时|暂停|pending|warning|unknown|paused|needs_approval|conflict/.test(s)
  ) {
    return "warning";
  }
  if (
    /正常|完成|已确认|已执行|成功|^晴$|ok|done|confirmed|applied|completed|approved|healthy|success/.test(
      s,
    )
  ) {
    return "success";
  }
  return "info";
}

export type ToolCardRenderer = (props: {
  tool: ToolCallView;
  refreshButton?: ReactNode;
}) => ReactNode;

const toolCardRegistry = createOwnerMapRegistry<{
  renderer: ToolCardRenderer;
  responseLayout?: ResponseLayout;
}>();

export const checkToolCardNames = toolCardRegistry.checkNames;
export function registerToolCardRenderer(
  toolName: string,
  renderer: ToolCardRenderer,
  options?: { ownerId?: string; responseLayout?: ResponseLayout },
): void {
  toolCardRegistry.set(
    toolName,
    { renderer, responseLayout: options?.responseLayout },
    options?.ownerId,
  );
}

export function unregisterToolCardsByOwner(ownerId: string): number {
  return toolCardRegistry.unregisterByOwner(ownerId);
}

export function getToolCardRenderer(toolName: string): ToolCardRenderer | undefined {
  return toolCardRegistry.get(toolName)?.renderer;
}

export function getToolCardOwner(toolName: string): string | undefined {
  return toolCardRegistry.getEntry(toolName)?.ownerId;
}

export function listToolCardRenderers(): Array<{
  toolName: string;
  ownerId: string;
  responseLayout?: ResponseLayout;
}> {
  return toolCardRegistry.entries().map(({ key, value, ownerId }) => ({
    toolName: key,
    ownerId: ownerId ?? "plugin",
    responseLayout: value.responseLayout,
  }));
}

export function subscribeToolCardRegistry(listener: () => void): () => void {
  return toolCardRegistry.subscribe(listener);
}

export function getToolCardRegistryVersion(): number {
  return toolCardRegistry.getVersion();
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

const ENTITY_REF_RE = /^[A-Z][A-Za-z0-9_]*\/\d+$/;

function parseJsonObjectSafe(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// Use the receipt, not a snapshot request, to distinguish similar calls in the process list.
function sourcePageLabel(output: string): string | undefined {
  const meta = parseJsonObjectSafe(output)?.meta;
  if (!meta || typeof meta !== "object" || !("sourcePage" in meta)) return;
  const source = meta.sourcePage;
  if (!source || typeof source !== "object" || !("page" in source) || !("count" in source)) return;
  const { page, count } = source;
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return;
  return `第 ${page} 页 · ${count} 条`;
}

// A table hint describes the raw result, not the model's selection for its answer.
export function isProcessTable(
  tool: ToolCallView,
  hasCustomRenderer: (operationId: string) => boolean = (id) => Boolean(getToolCardRenderer(id)),
): boolean {
  const hint = tool.uiHint;
  return Boolean(
    hint?.pinned &&
      hint.view === "table" &&
      tool.status === "completed" &&
      (!tool.outcome || tool.outcome === "confirmed") &&
      !(hint.operationId && hasCustomRenderer(hint.operationId)),
  );
}

type ToolCardProps = {
  tool: ToolCallView;
  onAction: (action: CocoUIAction) => void;
};

export function ToolCard({ tool, onAction }: ToolCardProps) {
  useSyncExternalStore(
    subscribeToolCardRegistry,
    getToolCardRegistryVersion,
    getToolCardRegistryVersion,
  );
  const CustomRenderer = getToolCardRenderer(tool.toolName);
  if (CustomRenderer) {
    return (
      <div
        className="min-w-0"
        data-ui-kind="tool-card"
        data-ui-owner={getToolCardOwner(tool.toolName) ?? "plugin"}
        data-ui-op={tool.uiHint?.operationId ?? tool.toolName}
        data-ui-data-ref={tool.dataRef}
        data-ui-key={`tool:${tool.toolCallId}`}
      >
        <CustomRenderer tool={tool} />
      </div>
    );
  }

  return <DefaultToolCard tool={tool} onAction={onAction} />;
}

function DefaultToolCard({ tool, onAction }: ToolCardProps) {
  const showTable = isProcessTable(tool);
  const sourcePage = showTable ? sourcePageLabel(tool.output) : undefined;
  const [expanded, setExpanded] = useState(false);
  const Icon = toolIcons[tool.toolName] ?? Wrench;

  const statusTone =
    tool.status === "running" ? "info" : tool.status === "error" ? "danger" : "success";
  const statusLabel =
    tool.status === "running" ? "执行中" : tool.status === "error" ? "失败" : "完成";
  const outcomeInfo = tool.outcome ? outcomeBadge[tool.outcome] : undefined;

  return (
    <div
      className="coco-surface-card my-2 overflow-hidden rounded-xl text-subheadline"
      data-ui-kind="tool-card"
      data-ui-owner="builtin"
      data-ui-op={tool.uiHint?.operationId ?? tool.toolName}
      data-ui-view={tool.uiHint?.view}
      data-ui-data-ref={tool.dataRef}
      data-ui-key={`tool:${tool.toolCallId}`}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/60 cursor-pointer"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        {showTable && tool.uiHint?.title ? (
          <span className="max-w-[45%] truncate font-medium" title={tool.toolName}>
            {tool.uiHint.title}
          </span>
        ) : (
          <span className="font-mono font-medium">{tool.toolName}</span>
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
          {sourcePage && <span className="mr-2 font-sans tabular-nums">{sourcePage}</span>}
          {showTable && tool.uiHint?.title && `${tool.toolName} `}
          {tool.argsSummary}
        </span>
        {tool.dataRef && (
          <span
            title={`dataRef: ${tool.dataRef}${tool.hasMore ? " (has more)" : ""}`}
            className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-caption text-muted-foreground"
          >
            <Database className="h-2.5 w-2.5" />
            {tool.hasMore ? "快照+" : "快照"}
          </span>
        )}
        {outcomeInfo && <Badge tone={outcomeInfo.tone}>{outcomeInfo.label}</Badge>}
        {tool.durationMs !== undefined && (
          <span className="shrink-0 text-caption text-muted-foreground">{tool.durationMs}ms</span>
        )}
        <Badge tone={statusTone}>{statusLabel}</Badge>
      </button>

      {expanded && (
        <div
          data-text-selectable
          className="space-y-2 border-t border-border/70 bg-muted/25 p-3 font-mono text-footnote"
        >
          {tool.recoveryHint && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 font-sans text-caption text-amber-700 dark:text-amber-300">
              {tool.recoveryHint}
            </div>
          )}
          {showTable && (
            <div className="font-sans">
              <PinnedToolOutputCard tool={tool} onAction={onAction} />
            </div>
          )}
          {tool.dataRef && (
            <div className="text-caption text-muted-foreground">
              dataRef: <span className="text-foreground">{tool.dataRef}</span>
              {tool.hasMore ? "（支持分页读取）" : ""}
            </div>
          )}
          {tool.argsSummary && (
            <div>
              <div className="mb-1 text-caption uppercase tracking-wider text-muted-foreground">
                Input
              </div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">
                {tool.argsSummary}
              </pre>
            </div>
          )}
          {tool.output && (
            <div>
              <div className="mb-1 text-caption uppercase tracking-wider text-muted-foreground">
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

/**
 * Shared renderer for pinned answer cards and lazily expanded process tables.
 */

export function PinnedToolOutputCard({ tool, onAction }: ToolCardProps) {
  useSyncExternalStore(
    subscribeToolCardRegistry,
    getToolCardRegistryVersion,
    getToolCardRegistryVersion,
  );
  const hint = tool.uiHint;
  const limit = 15;
  const registration =
    hint?.operationId &&
    tool.status !== "error" &&
    tool.outcome !== "rejected" &&
    tool.outcome !== "unknown" &&
    hint.view !== "recovery" &&
    hint.view !== "auth"
      ? toolCardRegistry.get(hint.operationId)
      : undefined;
  const PinnedCustomRenderer = registration?.renderer;
  const needsSnapshot =
    !PinnedCustomRenderer &&
    Boolean(tool.dataRef) &&
    (hint?.view === "table" ||
      hint?.view === "record" ||
      hint?.view === "chart" ||
      hint?.view === "diff");
  const {
    page,
    loading,
    expired,
    error: loadError,
    offset,
    setOffset,
  } = useDataSnapshot(tool.dataRef, { enabled: needsSnapshot, limit });

  if (!hint) return null;

  const title = hint.title || tool.toolName;

  const refreshButton =
    hint.operationId && hint.retryReadParams ? (
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          onAction({
            layer: "agent",
            id: `${tool.toolCallId}:refresh`,
            actionType: "cli_refresh_read",
            label: "重新拉取",
            params: {
              system: hint.system,
              operationId: hint.operationId,
              params: hint.retryReadParams,
            },
          })
        }
      >
        <RefreshCw className="mr-1 h-3 w-3" />
        重新拉取
      </Button>
    ) : null;

  if (PinnedCustomRenderer) {
    const owner = hint.operationId
      ? (getToolCardOwner(hint.operationId) ?? hint.ownerId ?? "plugin")
      : (hint.ownerId ?? "plugin");
    const card = (
      <div
        className="min-w-0"
        data-ui-kind="pinned"
        data-ui-owner={owner}
        data-ui-op={hint.operationId ?? tool.toolName}
        data-ui-view={hint.view}
        data-ui-data-ref={tool.dataRef}
        data-ui-key={`pinned:${tool.toolCallId}`}
        data-response-layout={registration.responseLayout === "summary" ? "summary" : undefined}
      >
        <RenderBoundary
          fallback={(message) => (
            <div className="my-2.5 rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-2 text-footnote text-red-700 dark:text-red-300">
              渲染插件卡片 `{title}` 失败：{message}
            </div>
          )}
        >
          <PinnedCustomRenderer tool={tool} refreshButton={refreshButton} />
        </RenderBoundary>
      </div>
    );
    return registration.responseLayout === "summary" ? (
      <div className="my-2.5" data-response-layout="summary">
        {card}
      </div>
    ) : (
      card
    );
  }

  const receipt = parseJsonObjectSafe(tool.output);

  if (hint.view === "recovery") {
    return (
      <div
        className="my-2.5"
        data-ui-kind="pinned"
        data-ui-owner="builtin"
        data-ui-op={hint.operationId ?? tool.toolName}
        data-ui-view="recovery"
        data-ui-key={`pinned:${tool.toolCallId}`}
      >
        <RecoveryCardView
          title={`结果不确定（禁止自动重放）：${title}`}
          message={tool.recoveryHint}
          recoveryCommand={hint.recoveryCommand}
          onVerify={() =>
            onAction({
              layer: "agent",
              id: `${tool.toolCallId}:verify`,
              actionType: "cli_verify_unknown",
              label: "只读核实",
              params: {
                system: hint.system,
                operationId: hint.operationId,
                recoveryCommand: hint.recoveryCommand,
                targetUri: hint.targetUri,
              },
            })
          }
          onCopy={(text) => onAction({ layer: "local", type: "copy", text })}
        />
      </div>
    );
  }

  if (hint.view === "auth") {
    return (
      <Card
        className="my-2.5 flex flex-wrap items-center justify-between gap-3 border-amber-500/35 bg-amber-500/10 px-3.5 py-3 text-footnote"
        data-ui-kind="pinned"
        data-ui-owner="builtin"
        data-ui-op={hint.operationId ?? tool.toolName}
        data-ui-view="auth"
        data-ui-key={`pinned:${tool.toolCallId}`}
      >
        <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
          <KeyRound className="h-4 w-4 shrink-0" />
          <span>{title}</span>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            onAction({
              layer: "local",
              type: "open_plugin_settings",
              pluginName: hint.system,
            })
          }
        >
          前往设置连接
        </Button>
      </Card>
    );
  }

  const fallbackPreview = receipt?.preview;
  const rawData = page?.data ?? fallbackPreview;

  if (hint.view === "table") {
    const rows = asRecordArray(rawData);
    const columns =
      hint.columns && hint.columns.length > 0
        ? hint.columns
        : rows[0]
          ? Object.keys(rows[0])
              .slice(0, 6)
              .map((key) => ({ key, label: key }))
          : [];

    return (
      <Card
        className="coco-surface-card my-2.5 overflow-hidden rounded-xl p-3.5 text-footnote"
        data-ui-kind="pinned"
        data-ui-owner="builtin"
        data-ui-op={hint.operationId ?? tool.toolName}
        data-ui-view="table"
        data-ui-data-ref={tool.dataRef}
        data-ui-key={`pinned:${tool.toolCallId}`}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Database className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium text-foreground">{title}</span>
            {page?.totalRows !== null && page?.totalRows !== undefined && (
              <span className="text-caption text-muted-foreground tabular-nums">
                {page.totalRows} 条
              </span>
            )}
          </div>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          {expired && refreshButton}
        </div>
        <DataTableView
          columns={columns}
          columnFormats={hint.columnFormats}
          rows={rows}
          page={page}
          limit={limit}
          offset={offset}
          loading={loading}
          error={loadError}
          onOffsetChange={setOffset}
          renderCell={(row, col, colIdx) => {
            const text = formatCell(row[col.key]);
            const entityRef =
              typeof row.type === "string" &&
              (typeof row.id === "number" || typeof row.id === "string")
                ? `${row.type}/${String(row.id)}`
                : null;
            const isStatus = hint.statusField === col.key;
            const isEntityLink =
              (colIdx === 0 && Boolean(entityRef) && ENTITY_REF_RE.test(text)) ||
              hint.entityRefField === col.key;
            if (isStatus && text !== "—") {
              return <Badge tone={resolveStatusBadgeTone(text)}>{text}</Badge>;
            }
            if (isEntityLink && text !== "—") {
              return (
                <button
                  type="button"
                  onClick={() =>
                    onAction({
                      layer: "agent",
                      id: `${tool.toolCallId}:inspect:${text}`,
                      actionType: "cli_inspect_entity",
                      label: `查看 ${text}`,
                      params: { system: hint.system, target: text },
                    })
                  }
                  className="font-mono text-primary underline-offset-2 hover:underline cursor-pointer"
                >
                  {text}
                </button>
              );
            }
            return text;
          }}
        />
      </Card>
    );
  }

  if (hint.view === "record") {
    const record =
      rawData && typeof rawData === "object" && !Array.isArray(rawData)
        ? (rawData as Record<string, unknown>)
        : null;
    const items = record
      ? Object.entries(record)
          .slice(0, 24)
          .map(([label, value]) => ({ label, value: formatCell(value) }))
      : [];
    return (
      <Card
        className="coco-surface-card my-2.5 overflow-hidden rounded-xl p-3.5 text-footnote"
        data-ui-kind="pinned"
        data-ui-owner="builtin"
        data-ui-op={hint.operationId ?? tool.toolName}
        data-ui-view="record"
        data-ui-data-ref={tool.dataRef}
        data-ui-key={`pinned:${tool.toolCallId}`}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="font-mono font-medium text-foreground">{title}</span>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          {expired && refreshButton}
        </div>
        <div className="mb-2">
          <SnapshotStatusNotice loading={loading} error={loadError} />
        </div>
        <KvListView items={items} monoKeys />
      </Card>
    );
  }

  if (hint.view === "chart") {
    const items = asRecordArray(rawData).map((item) => {
      const labelKey = hint.labelField ?? Object.keys(item)[0] ?? "label";
      const valueKey =
        hint.valueFields?.[0] ??
        Object.keys(item).find((k) => typeof item[k] === "number") ??
        "value";
      return {
        label: formatCell(item[labelKey]),
        value: Number(item[valueKey] ?? 0) || 0,
      };
    });
    return (
      <Card
        className="coco-surface-card my-2.5 overflow-hidden rounded-xl p-3.5 text-footnote"
        data-ui-kind="pinned"
        data-ui-owner="builtin"
        data-ui-op={hint.operationId ?? tool.toolName}
        data-ui-view="chart"
        data-ui-data-ref={tool.dataRef}
        data-ui-key={`pinned:${tool.toolCallId}`}
      >
        <div className="mb-2 empty:hidden">
          <SnapshotStatusNotice loading={loading} error={loadError} />
        </div>
        <BarChartView
          title={title}
          items={items}
          unit={hint.unit}
          headerAction={expired ? refreshButton : null}
          onSelectItem={(item) =>
            onAction({
              layer: "agent",
              id: `${tool.toolCallId}:group:${item.label}`,
              actionType: "cli_drill_group",
              label: `查看 ${item.label}`,
              params: { system: hint.system, label: item.label },
            })
          }
        />
      </Card>
    );
  }

  if (hint.view === "diff") {
    return (
      <Card
        className="coco-surface-card my-2.5 overflow-hidden rounded-xl border-amber-500/30 p-3.5 text-footnote"
        data-ui-kind="pinned"
        data-ui-owner="builtin"
        data-ui-op={hint.operationId ?? tool.toolName}
        data-ui-view="diff"
        data-ui-data-ref={tool.dataRef}
        data-ui-key={`pinned:${tool.toolCallId}`}
      >
        <div className="mb-2 empty:hidden">
          <SnapshotStatusNotice loading={loading} error={loadError} />
        </div>
        <DiffListView title={title} hash={hint.preimageHash} rows={asRecordArray(rawData)} />
      </Card>
    );
  }

  return null;
}

export function ApprovalCard({
  approval,
  onDecision,
  onEditScheduleDraft,
}: {
  approval: ApprovalRecord;
  onDecision: (approvalId: string, decision: "approve" | "deny") => Promise<void> | void;
  onEditScheduleDraft?: (approval: ApprovalRecord) => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const hasDraft = Boolean(approval.scheduleDraft && onEditScheduleDraft);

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
        <span className="text-body font-medium">
          {hasDraft ? approval.toolName : `需要人工审批：${approval.toolName}`}
        </span>
        {!hasDraft && (
          <Badge tone={approval.riskLevel === "high" ? "danger" : "warning"}>
            {approval.riskLevel === "high" ? "高风险" : "敏感操作"}
          </Badge>
        )}
      </div>
      <pre
        data-text-selectable
        className="mb-3 max-h-40 overflow-auto rounded-lg border border-border bg-background/70 p-2.5 font-mono text-footnote whitespace-pre-wrap break-all"
      >
        {approval.preview}
      </pre>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-caption text-muted-foreground">
          超时自动拒绝：{new Date(approval.expiresAt).toLocaleTimeString()}
        </span>
        <div className="flex flex-wrap gap-2">
          {hasDraft && (
            <Button
              size="sm"
              variant="secondary"
              disabled={submitting}
              onClick={() => onEditScheduleDraft?.(approval)}
            >
              打开编辑窗口
            </Button>
          )}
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
            variant={hasDraft ? "primary" : "destructive"}
            disabled={submitting}
            onClick={() => void handle("approve")}
          >
            {hasDraft ? "直接保存" : "允许执行"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
