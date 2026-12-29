import {
  AlertTriangle,
  BarChart3,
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
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getErrorMessage } from "@/lib/errors";
import { type ApprovalRecord, type DataSnapshotPageDto, orpc, type ToolCallView } from "@/lib/orpc";
import type { CocoUIAction } from "./BlockRegistry";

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

const ENTITY_REF_RE = /^[A-Z][A-Za-z0-9_]*\/\d+$/;

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (
      typeof rec.type === "string" &&
      (typeof rec.id === "number" || typeof rec.id === "string")
    ) {
      return `${rec.type}/${String(rec.id)}`;
    }
    if (typeof rec.name === "string") return rec.name;
    if (typeof rec.code === "string") return rec.code;
  }
  return JSON.stringify(value);
}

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

export function ToolCard({ tool }: { tool: ToolCallView }) {
  useSyncExternalStore(subscribeToolCardRegistry, getToolCardRegistryVersion);
  const CustomRenderer = getToolCardRenderer(tool.toolName);
  if (CustomRenderer) {
    return <CustomRenderer tool={tool} />;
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

/**
 * Deterministic inline card rendered directly from authoritative CLI/plugin `dataRef`
 * and `uiHint` metadata — stays visible outside folded `TurnProcessSummary` rows so
 * tables, records, charts, diffs, and unknown-outcome recovery controls survive turn end.
 */
export function PinnedToolOutputCard({
  tool,
  onAction,
}: {
  tool: ToolCallView;
  onAction: (action: CocoUIAction) => void;
}) {
  const hint = tool.uiHint;
  const [page, setPage] = useState<DataSnapshotPageDto | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [expired, setExpired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const limit = 15;

  const needsSnapshot =
    Boolean(tool.dataRef) &&
    (hint?.view === "table" ||
      hint?.view === "record" ||
      hint?.view === "chart" ||
      hint?.view === "diff");

  useEffect(() => {
    if (!needsSnapshot || !tool.dataRef) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setExpired(false);
    orpc.dataRef
      .getPage({ dataRef: tool.dataRef, offset, limit })
      .then((res) => {
        if (!cancelled) setPage(res);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = getErrorMessage(err, "加载快照失败");
        if (/not found|expired/i.test(msg)) {
          setExpired(true);
          setLoadError("数据快照已过期");
        } else {
          setLoadError(msg);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsSnapshot, tool.dataRef, offset]);

  if (!hint) return null;

  const receipt = parseJsonObjectSafe(tool.output);
  const title = hint.title || tool.toolName;

  if (hint.view === "recovery") {
    const recoveryCmd = hint.recoveryCommand?.join(" ");
    return (
      <Card className="my-2.5 border-amber-500/40 bg-amber-500/10 p-3.5 text-[12px]">
        <div className="mb-1.5 flex items-center gap-2 font-medium text-amber-800 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>结果不确定（禁止自动重放）：{title}</span>
        </div>
        {tool.recoveryHint && (
          <p className="mb-2 text-amber-800/90 dark:text-amber-200/90">{tool.recoveryHint}</p>
        )}
        {recoveryCmd && (
          <pre
            data-text-selectable
            className="mb-2.5 overflow-x-auto rounded-lg border border-amber-500/25 bg-background/80 px-2.5 py-1.5 font-mono text-[11px]"
          >
            {recoveryCmd}
          </pre>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              onAction({
                layer: "agent",
                id: `${tool.toolCallId}:verify`,
                actionType: "cli_verify_unknown",
                label: "只读核实",
                params: {
                  operationId: hint.operationId,
                  recoveryCommand: hint.recoveryCommand,
                  targetUri: hint.targetUri,
                },
              })
            }
          >
            <RefreshCw className="mr-1 h-3 w-3" />
            执行只读核实
          </Button>
          {recoveryCmd && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onAction({ layer: "local", type: "copy", text: recoveryCmd })}
            >
              复制命令
            </Button>
          )}
        </div>
      </Card>
    );
  }

  if (hint.view === "auth") {
    return (
      <Card className="my-2.5 flex flex-wrap items-center justify-between gap-3 border-amber-500/35 bg-amber-500/10 px-3.5 py-3 text-[12px]">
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
              type: "prefill_input",
              text: `请指引我在「设置 → 扩展」中完成 ${hint.system ?? title} 的登录连接。`,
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

  const renderRefreshButton = () =>
    expired && hint.operationId && hint.retryReadParams ? (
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

  if (hint.view === "table") {
    const rows = Array.isArray(rawData)
      ? rawData.filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object" && !Array.isArray(item)),
        )
      : [];
    const columns =
      hint.columns && hint.columns.length > 0
        ? hint.columns
        : rows[0]
          ? Object.keys(rows[0])
              .slice(0, 6)
              .map((key) => ({ key, label: key }))
          : [];

    return (
      <Card className="coco-surface-card my-2.5 overflow-hidden rounded-xl p-3.5 text-[12px]">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Database className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium text-foreground">{title}</span>
            {page?.totalRows !== null && page?.totalRows !== undefined && (
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {page.totalRows} 条
              </span>
            )}
          </div>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          {renderRefreshButton()}
        </div>
        {loadError && (
          <div className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
            {loadError}
          </div>
        )}
        <div className="overflow-x-auto rounded-lg border border-border/70">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead className="bg-muted/45 text-muted-foreground">
              <tr>
                {columns.map((col) => (
                  <th key={col.key} className="whitespace-nowrap px-3 py-1.5 font-medium">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, columns.length)}
                    className="px-3 py-4 text-center text-muted-foreground"
                  >
                    暂无数据
                  </td>
                </tr>
              ) : (
                rows.map((row, rowIdx) => {
                  const rowKey =
                    typeof row.id === "string" || typeof row.id === "number"
                      ? `id:${String(row.type ?? "")}:${row.id}:${rowIdx}`
                      : `${columns.map((c) => formatCell(row[c.key])).join("|")}:${rowIdx}`;
                  const entityRef =
                    typeof row.type === "string" &&
                    (typeof row.id === "number" || typeof row.id === "string")
                      ? `${row.type}/${String(row.id)}`
                      : null;
                  return (
                    <tr key={rowKey} className="hover:bg-muted/25">
                      {columns.map((col, colIdx) => {
                        const text = formatCell(row[col.key]);
                        const isStatus = hint.statusField === col.key;
                        const isEntityLink =
                          (colIdx === 0 && Boolean(entityRef) && ENTITY_REF_RE.test(text)) ||
                          hint.entityRefField === col.key;
                        return (
                          <td key={col.key} className="px-3 py-1.5 align-top text-foreground">
                            {isStatus && text !== "—" ? (
                              <Badge tone="info">{text}</Badge>
                            ) : isEntityLink && text !== "—" ? (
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
                            ) : (
                              text
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {page && page.totalRows !== null && page.totalRows > limit && (
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="tabular-nums">
              {page.offset + 1}–{Math.min(page.offset + limit, page.totalRows)} / {page.totalRows}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={offset <= 0 || loading}
                onClick={() => setOffset((prev) => Math.max(0, prev - limit))}
              >
                上一页
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!page.hasMore || loading}
                onClick={() => setOffset((prev) => prev + limit)}
              >
                下一页
              </Button>
            </div>
          </div>
        )}
      </Card>
    );
  }

  if (hint.view === "record") {
    const record =
      rawData && typeof rawData === "object" && !Array.isArray(rawData)
        ? (rawData as Record<string, unknown>)
        : null;
    const entries = record ? Object.entries(record).slice(0, 24) : [];
    return (
      <Card className="coco-surface-card my-2.5 overflow-hidden rounded-xl p-3.5 text-[12px]">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="font-mono font-medium text-foreground">{title}</span>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          {renderRefreshButton()}
        </div>
        {loadError && (
          <div className="mb-2 text-[11px] text-amber-700 dark:text-amber-300">{loadError}</div>
        )}
        {entries.length === 0 ? (
          <div className="text-muted-foreground">暂无字段数据</div>
        ) : (
          <dl className="grid grid-cols-[minmax(96px,auto)_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-muted/30 p-3">
            {entries.map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="font-mono text-muted-foreground">{key}</dt>
                <dd className="min-w-0 break-words text-foreground">{formatCell(value)}</dd>
              </div>
            ))}
          </dl>
        )}
      </Card>
    );
  }

  if (hint.view === "chart") {
    const items = Array.isArray(rawData)
      ? rawData
          .filter((item): item is Record<string, unknown> =>
            Boolean(item && typeof item === "object" && !Array.isArray(item)),
          )
          .map((item) => {
            const labelKey = hint.labelField ?? Object.keys(item)[0] ?? "label";
            const valueKey =
              hint.valueFields?.[0] ??
              Object.keys(item).find((k) => typeof item[k] === "number") ??
              "value";
            return {
              label: formatCell(item[labelKey]),
              value: Number(item[valueKey] ?? 0) || 0,
            };
          })
      : [];
    const maxVal = Math.max(1, ...items.map((item) => item.value));
    return (
      <Card className="coco-surface-card my-2.5 overflow-hidden rounded-xl p-3.5 text-[12px]">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <BarChart3 className="h-3.5 w-3.5 text-muted-foreground" />
            <span>{title}</span>
          </div>
          {renderRefreshButton()}
        </div>
        <div className="space-y-2">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() =>
                onAction({
                  layer: "agent",
                  id: `${tool.toolCallId}:group:${item.label}`,
                  actionType: "cli_drill_group",
                  label: `查看 ${item.label}`,
                  params: { system: hint.system, label: item.label },
                })
              }
              className="block w-full text-left hover:opacity-85 cursor-pointer"
            >
              <div className="mb-0.5 flex items-center justify-between gap-2">
                <span className="truncate text-foreground">{item.label}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {item.value}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${Math.max(2, (item.value / maxVal) * 100)}%` }}
                />
              </div>
            </button>
          ))}
        </div>
      </Card>
    );
  }

  if (hint.view === "diff") {
    const diffs = Array.isArray(rawData)
      ? rawData.filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object" && !Array.isArray(item)),
        )
      : [];
    return (
      <Card className="coco-surface-card my-2.5 overflow-hidden rounded-xl border-amber-500/30 p-3.5 text-[12px]">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">{title}</span>
          {hint.preimageHash && (
            <span className="font-mono text-[10px] text-muted-foreground">
              hash: {hint.preimageHash.slice(0, 12)}
            </span>
          )}
        </div>
        {diffs.length === 0 ? (
          <div className="text-muted-foreground">无字段变更</div>
        ) : (
          <div className="space-y-1 rounded-lg bg-muted/35 p-2.5 font-mono text-[11px]">
            {diffs.map((entry) => {
              const field = formatCell(entry.field ?? entry.path ?? "field");
              const before = entry.before ?? entry.observed;
              const after = entry.after ?? entry.proposed;
              const rowKey = `${formatCell(entry.targetUri ?? "")}:${field}:${formatCell(before)}:${formatCell(after)}`;
              return (
                <div key={rowKey} className="break-all">
                  <span className="text-muted-foreground">{field}: </span>
                  <span className="line-through opacity-60">{formatCell(before)}</span>
                  {" → "}
                  <span className="font-semibold text-foreground">{formatCell(after)}</span>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    );
  }

  return null;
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
