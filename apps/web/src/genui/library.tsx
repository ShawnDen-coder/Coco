import {
  createLibrary,
  type DefinedAction,
  type DefinedComponent,
  defineAction,
  defineComponent,
  FormNameContext,
  type Library,
  useIsStreaming,
  useRenderNode,
} from "@openuidev/react-lang";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { z } from "zod/v4";
import { getErrorMessage } from "@/lib/errors";
import { type DataSnapshotPageDto, orpc } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { deriveCardActionId, useOpenUICardContext } from "./card-context";

const NON_REENTRANT_STATUSES = new Set(["pending", "in_flight", "applied", "unknown"]);

const STATUS_BADGE_MAP: Record<string, { label: string; className: string }> = {
  pending: { label: "处理中", className: "bg-muted text-muted-foreground" },
  in_flight: { label: "执行中", className: "bg-muted text-muted-foreground" },
  needs_approval: {
    label: "待确认",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  applied: {
    label: "已执行",
    className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  rejected: { label: "已拒绝", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  conflict: {
    label: "版本冲突",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  failed: { label: "失败", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  unknown: {
    label: "待核实",
    className: "bg-amber-500/20 text-amber-800 dark:text-amber-200",
  },
};

const cocoRpcAction = defineAction({
  name: "coco_rpc",
  description: "Invoke a server-governed Operation through Coco's safe UI action pipeline.",
  params: z.object({
    actionType: z.string(),
    actionId: z.string().optional(),
    operationId: z.string().optional(),
    targetScope: z.string().optional(),
    isWrite: z.boolean().optional(),
    entityUris: z.array(z.string()).optional(),
    expectedPreimageHash: z.string().optional(),
    label: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
});

const cocoAgentAction = defineAction({
  name: "coco_agent",
  description: "Route a structured UI action back to the Agent conversation for reasoning.",
  params: z.object({
    actionType: z.string(),
    label: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
});

const Card = defineComponent({
  name: "Card",
  description:
    "Root container card for structured content and actions. Attach authoritative entityUris, sourceDataRef, and expectedPreimageHash copied from tool outputs when present.",
  props: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    entityUris: z.array(z.string()).optional(),
    sourceDataRef: z.string().optional(),
    expectedPreimageHash: z.string().optional(),
    children: z.array(z.any()).optional(),
  }),
  component: ({ props, bindSource }) => {
    const renderNode = useRenderNode();
    return (
      <section
        {...(bindSource?.() ?? {})}
        className="coco-surface-card my-2.5 overflow-hidden rounded-xl border border-border/80 bg-card/90 p-4"
      >
        <div className="mb-3">
          <h3 className="text-[14px] font-semibold leading-snug text-foreground">{props.title}</h3>
          {props.subtitle && (
            <p className="mt-0.5 text-[12px] text-muted-foreground">{props.subtitle}</p>
          )}
        </div>
        <div className="space-y-3">{renderNode(props.children)}</div>
      </section>
    );
  },
});

const KvList = defineComponent({
  name: "KvList",
  description:
    "Compact key-value summary list for displaying entity attributes, inline or loaded from an authoritative server dataRef snapshot.",
  props: z.object({
    items: z
      .array(
        z.object({
          label: z.string(),
          value: z.string(),
        }),
      )
      .optional(),
    dataRef: z.string().optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const [loaded, setLoaded] = useState<Record<string, unknown> | null>(null);
    const activeDataRef = props.dataRef ?? (props.items?.length ? undefined : ctx.sourceDataRef);

    useEffect(() => {
      if (!activeDataRef) return;
      let cancelled = false;
      orpc.dataRef
        .getPage({ dataRef: activeDataRef, offset: 0, limit: 1 })
        .then((res) => {
          if (cancelled) return;
          if (res.data && typeof res.data === "object" && !Array.isArray(res.data)) {
            setLoaded(res.data as Record<string, unknown>);
          }
        })
        .catch(() => {
          if (!cancelled) ctx.markExpired();
        });
      return () => {
        cancelled = true;
      };
    }, [activeDataRef, ctx.markExpired]);

    const items =
      props.items && props.items.length > 0
        ? props.items
        : loaded
          ? Object.entries(loaded)
              .slice(0, 24)
              .map(([label, val]) => ({ label, value: formatCellValue(val) }))
          : [];

    const seen = new Map<string, number>();
    return (
      <dl className="grid grid-cols-[minmax(96px,auto)_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-muted/35 p-3 text-[12px]">
        {items.map((item) => {
          const base = `${item.label}:${item.value}`;
          const count = (seen.get(base) ?? 0) + 1;
          seen.set(base, count);
          return (
            <div key={`${base}#${count}`} className="contents">
              <dt className="text-muted-foreground">{item.label}</dt>
              <dd className="min-w-0 break-words font-medium text-foreground">{item.value}</dd>
            </div>
          );
        })}
      </dl>
    );
  },
});

const DataTable = defineComponent({
  name: "DataTable",
  description:
    "Tabular view supporting inline rows or authoritative paginated loading via a server dataRef snapshot.",
  props: z.object({
    columns: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
      }),
    ),
    rows: z.array(z.record(z.string(), z.unknown())).optional(),
    dataRef: z.string().optional(),
    pageSize: z.number().int().positive().max(100).optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const [page, setPage] = useState<DataSnapshotPageDto | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [offset, setOffset] = useState(0);
    const limit = props.pageSize ?? 20;
    const activeDataRef = props.dataRef ?? ctx.sourceDataRef;

    useEffect(() => {
      if (!activeDataRef) return;
      let cancelled = false;
      setLoading(true);
      setLoadError(null);
      orpc.dataRef
        .getPage({ dataRef: activeDataRef, offset, limit })
        .then((res) => {
          if (!cancelled) setPage(res);
        })
        .catch((err) => {
          if (cancelled) return;
          const msg = getErrorMessage(err, "加载数据失败");
          if (/not found|expired/i.test(msg)) {
            ctx.markExpired();
            setLoadError("数据快照已过期（只读）");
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
    }, [activeDataRef, offset, limit, ctx.markExpired]);

    const resolvedRows = (() => {
      if (page && Array.isArray(page.data)) {
        return page.data as Array<Record<string, unknown>>;
      }
      return props.rows ?? [];
    })();

    return (
      <div className="space-y-2">
        {loading && (
          <div className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" />
            正在读取快照...
          </div>
        )}
        {loadError && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
            {loadError}
          </div>
        )}
        <div className="overflow-x-auto rounded-lg border border-border/70">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead className="bg-muted/45 text-muted-foreground">
              <tr>
                {props.columns.map((col) => (
                  <th key={col.key} className="whitespace-nowrap px-3 py-2 font-medium">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {resolvedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, props.columns.length)}
                    className="px-3 py-4 text-center text-muted-foreground"
                  >
                    暂无数据
                  </td>
                </tr>
              ) : (
                resolvedRows.map((row, rowIdx) => {
                  const rowKey =
                    typeof row.id === "string" || typeof row.id === "number"
                      ? `id:${row.id}:${rowIdx}`
                      : `${props.columns.map((c) => formatCellValue(row[c.key])).join("|")}:${rowIdx}`;
                  return (
                    <tr key={rowKey} className="hover:bg-muted/25">
                      {props.columns.map((col) => (
                        <td key={col.key} className="px-3 py-2 align-top text-foreground">
                          {formatCellValue(row[col.key])}
                        </td>
                      ))}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {page && page.totalRows !== null && page.totalRows > limit && (
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              第 {page.offset + 1}–{Math.min(page.offset + limit, page.totalRows)} 条，共{" "}
              {page.totalRows} 条
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={offset <= 0 || loading}
                onClick={() => setOffset((prev) => Math.max(0, prev - limit))}
                className="rounded border border-border px-2 py-0.5 hover:bg-muted disabled:opacity-40 cursor-pointer"
              >
                上一页
              </button>
              <button
                type="button"
                disabled={!page.hasMore || loading}
                onClick={() => setOffset((prev) => prev + limit)}
                className="rounded border border-border px-2 py-0.5 hover:bg-muted disabled:opacity-40 cursor-pointer"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
});

const Form = defineComponent({
  name: "Form",
  description: "Named form container grouping input fields whose edits are preserved by the host.",
  props: z.object({
    name: z.string(),
    children: z.array(z.any()).optional(),
  }),
  component: ({ props }) => {
    const renderNode = useRenderNode();
    return (
      <FormNameContext.Provider value={props.name}>
        <div className="space-y-2.5 rounded-lg border border-border/60 bg-muted/20 p-3">
          {renderNode(props.children)}
        </div>
      </FormNameContext.Provider>
    );
  },
});

const TextField = defineComponent({
  name: "TextField",
  description: "Single-line text input stored in host-owned card state.",
  props: z.object({
    name: z.string(),
    label: z.string(),
    placeholder: z.string().optional(),
    defaultValue: z.string().optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const formName = useContext(FormNameContext);
    const fieldKey = formName ? `${formName}.${props.name}` : props.name;
    const isStreaming = useIsStreaming();
    useEffect(() => {
      ctx.declareField(fieldKey, props.defaultValue ?? "");
    }, [ctx.declareField, fieldKey, props.defaultValue]);
    const raw = ctx.getField(fieldKey);
    const value = typeof raw === "string" ? raw : (props.defaultValue ?? "");

    return (
      <label className="block space-y-1 text-[12px]">
        <span className="font-medium text-foreground/90">{props.label}</span>
        <input
          type="text"
          value={value}
          placeholder={props.placeholder}
          disabled={isStreaming || !ctx.closed}
          onChange={(e) => ctx.setField(fieldKey, e.target.value)}
          className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-[12px] text-foreground outline-none focus:border-ring disabled:opacity-50"
        />
      </label>
    );
  },
});

const SelectField = defineComponent({
  name: "SelectField",
  description: "Dropdown select input stored in host-owned card state.",
  props: z.object({
    name: z.string(),
    label: z.string(),
    options: z.array(
      z.object({
        label: z.string(),
        value: z.string(),
      }),
    ),
    defaultValue: z.string().optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const formName = useContext(FormNameContext);
    const fieldKey = formName ? `${formName}.${props.name}` : props.name;
    const isStreaming = useIsStreaming();
    const fallback = props.defaultValue ?? props.options[0]?.value ?? "";
    useEffect(() => {
      ctx.declareField(fieldKey, fallback);
    }, [ctx.declareField, fieldKey, fallback]);
    const raw = ctx.getField(fieldKey);
    const value = typeof raw === "string" ? raw : fallback;

    return (
      <label className="block space-y-1 text-[12px]">
        <span className="font-medium text-foreground/90">{props.label}</span>
        <select
          value={value}
          disabled={isStreaming || !ctx.closed}
          onChange={(e) => ctx.setField(fieldKey, e.target.value)}
          className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-[12px] text-foreground outline-none focus:border-ring disabled:opacity-50"
        >
          {props.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
    );
  },
});

const ActionBar = defineComponent({
  name: "ActionBar",
  description: "Horizontal container for action buttons.",
  props: z.object({
    children: z.array(z.any()).optional(),
  }),
  component: ({ props }) => {
    const renderNode = useRenderNode();
    return (
      <div className="flex flex-wrap items-center gap-2 pt-1">{renderNode(props.children)}</div>
    );
  },
});

const ActionButton = defineComponent({
  name: "ActionButton",
  description:
    "Interactive button supporting local, agent, or server-governed rpc actions. Write rpc buttons are automatically gated by streaming, stale, expired, approval, and unknown states.",
  props: z.object({
    label: z.string(),
    actionType: z.string(),
    actionId: z.string().optional(),
    operationId: z.string().optional(),
    targetScope: z.string().optional(),
    layer: z.enum(["rpc", "agent", "local"]).optional(),
    variant: z.enum(["default", "primary", "danger"]).optional(),
    isWrite: z.boolean().optional(),
    entityUris: z.array(z.string()).optional(),
    expectedPreimageHash: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const isStreaming = useIsStreaming();
    const layer = props.layer ?? "rpc";
    const isWrite = layer === "rpc" && props.isWrite !== false;
    const actionId = deriveCardActionId({
      cardId: ctx.cardId,
      explicitId: props.actionId,
      operationId: props.operationId,
      actionType: props.actionType,
      label: props.label,
    });
    const currentState = ctx.actionStates[actionId];
    const blockedByState = Boolean(
      isWrite && currentState && NON_REENTRANT_STATUSES.has(currentState.status),
    );
    const disabled =
      (layer !== "local" && (isStreaming || !ctx.closed)) ||
      (isWrite && (ctx.stale || ctx.expired || blockedByState));
    const badge = currentState ? STATUS_BADGE_MAP[currentState.status] : undefined;

    const handleClick = () => {
      if (disabled) return;
      if (layer === "local") {
        if (props.actionType === "copy" && typeof props.params?.text === "string") {
          ctx.dispatchAction({ layer: "local", type: "copy", text: props.params.text });
        } else if (props.actionType === "open_url" && typeof props.params?.url === "string") {
          ctx.dispatchAction({ layer: "local", type: "open_url", url: props.params.url });
        } else if (props.actionType === "prefill_input" && typeof props.params?.text === "string") {
          ctx.dispatchAction({ layer: "local", type: "prefill_input", text: props.params.text });
        }
        return;
      }

      const dirty = ctx.getDirtyFields();
      if (layer === "agent") {
        ctx.dispatchAction({
          layer: "agent",
          id: actionId,
          actionType: props.actionType,
          label: props.label,
          params: props.params,
          formState: Object.keys(dirty).length > 0 ? dirty : undefined,
        });
        return;
      }

      const mergedParams = { ...(props.params ?? {}), ...dirty };
      const entityUris = [...new Set([...ctx.entityUris, ...(props.entityUris ?? [])])];
      ctx.dispatchAction({
        layer: "rpc",
        type: "action.runUi",
        actionId,
        cardId: ctx.cardId,
        operationId: props.operationId ?? props.actionType,
        targetScope: props.targetScope,
        entityUris,
        expectedPreimageHash: props.expectedPreimageHash ?? ctx.expectedPreimageHash,
        label: props.label,
        isWrite,
        cardClosed: ctx.closed,
        cardStale: ctx.stale,
        cardExpired: ctx.expired,
        params: mergedParams,
      });
    };

    return (
      <button
        type="button"
        disabled={disabled}
        onClick={handleClick}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
          props.variant === "primary"
            ? "border-foreground/10 bg-foreground text-background hover:bg-foreground/90"
            : props.variant === "danger"
              ? "border-red-500/30 bg-red-500/10 text-red-700 hover:bg-red-500/20 dark:text-red-300"
              : "border-border bg-background text-foreground hover:bg-muted",
        )}
      >
        {(currentState?.status === "pending" || currentState?.status === "in_flight") && (
          <Loader2 className="h-3 w-3 animate-spin" />
        )}
        <span>{props.label}</span>
        {badge && (
          <span className={cn("rounded px-1.5 py-0.5 text-[10px]", badge.className)}>
            {badge.label}
          </span>
        )}
      </button>
    );
  },
});

const SummaryChart = defineComponent({
  name: "SummaryChart",
  description:
    "Horizontal bar chart for grouped CLI/aggregate `--json` outputs (`summarize`), supporting inline items or an authoritative `dataRef` snapshot.",
  props: z.object({
    title: z.string().optional(),
    items: z
      .array(
        z.object({
          label: z.string(),
          value: z.number(),
        }),
      )
      .optional(),
    dataRef: z.string().optional(),
    labelField: z.string().optional(),
    valueField: z.string().optional(),
    unit: z.string().optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const [remoteItems, setRemoteItems] = useState<Array<{ label: string; value: number }> | null>(
      null,
    );
    const activeDataRef = props.dataRef ?? (props.items?.length ? undefined : ctx.sourceDataRef);

    useEffect(() => {
      if (!activeDataRef) return;
      let cancelled = false;
      orpc.dataRef
        .getPage({ dataRef: activeDataRef, offset: 0, limit: 50 })
        .then((res) => {
          if (cancelled || !Array.isArray(res.data)) return;
          const mapped = res.data
            .filter((row): row is Record<string, unknown> =>
              Boolean(row && typeof row === "object" && !Array.isArray(row)),
            )
            .map((row) => {
              const lKey = props.labelField ?? Object.keys(row)[0] ?? "label";
              const vKey =
                props.valueField ??
                Object.keys(row).find((k) => typeof row[k] === "number") ??
                "value";
              return { label: formatCellValue(row[lKey]), value: Number(row[vKey] ?? 0) || 0 };
            });
          setRemoteItems(mapped);
        })
        .catch(() => {
          if (!cancelled) ctx.markExpired();
        });
      return () => {
        cancelled = true;
      };
    }, [activeDataRef, props.labelField, props.valueField, ctx.markExpired]);

    const items = props.items && props.items.length > 0 ? props.items : (remoteItems ?? []);
    const maxVal = Math.max(1, ...items.map((item) => item.value));

    return (
      <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3 text-[12px]">
        {props.title && (
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <BarChart3 className="h-3.5 w-3.5 text-muted-foreground" />
            <span>{props.title}</span>
          </div>
        )}
        {items.length === 0 ? (
          <div className="text-muted-foreground">暂无聚合数据</div>
        ) : (
          <div className="space-y-2">
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() =>
                  ctx.dispatchAction({
                    layer: "agent",
                    id: `${ctx.cardId}:chart:${item.label}`,
                    actionType: "cli_drill_group",
                    label: `查看 ${item.label}`,
                    params: { label: item.label, value: item.value },
                  })
                }
                className="block w-full text-left hover:opacity-85 cursor-pointer"
              >
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <span className="truncate text-foreground">{item.label}</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {item.value}
                    {props.unit ? ` ${props.unit}` : ""}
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
        )}
      </div>
    );
  },
});

const DiffCard = defineComponent({
  name: "DiffCard",
  description:
    "Server-computed field diff preview (`--dry-run --diff`), locked by `preimageHash` so humans verify exact before/after values before committing.",
  props: z.object({
    title: z.string().optional(),
    targetUri: z.string().optional(),
    preimageHash: z.string().optional(),
    changes: z
      .array(
        z.object({
          field: z.string(),
          operation: z.string().optional(),
          before: z.unknown().optional(),
          after: z.unknown().optional(),
          observed: z.unknown().optional(),
          proposed: z.unknown().optional(),
        }),
      )
      .optional(),
    dataRef: z.string().optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const [remoteChanges, setRemoteChanges] = useState<Array<Record<string, unknown>> | null>(null);
    const activeDataRef = props.dataRef ?? (props.changes?.length ? undefined : ctx.sourceDataRef);

    useEffect(() => {
      if (!activeDataRef) return;
      let cancelled = false;
      orpc.dataRef
        .getPage({ dataRef: activeDataRef, offset: 0, limit: 50 })
        .then((res) => {
          if (cancelled || !Array.isArray(res.data)) return;
          setRemoteChanges(
            res.data.filter((item): item is Record<string, unknown> =>
              Boolean(item && typeof item === "object" && !Array.isArray(item)),
            ),
          );
        })
        .catch(() => {
          if (!cancelled) ctx.markExpired();
        });
      return () => {
        cancelled = true;
      };
    }, [activeDataRef, ctx.markExpired]);

    const rows =
      props.changes && props.changes.length > 0
        ? (props.changes as Array<Record<string, unknown>>)
        : (remoteChanges ?? []);
    const hash = props.preimageHash ?? ctx.expectedPreimageHash;

    return (
      <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-foreground">
            {props.title ?? props.targetUri ?? "变更预览"}
          </span>
          {hash && (
            <span className="font-mono text-[10px] text-muted-foreground">
              hash: {hash.slice(0, 12)}
            </span>
          )}
        </div>
        {rows.length === 0 ? (
          <div className="text-muted-foreground">无字段变更</div>
        ) : (
          <div className="space-y-1 rounded-md bg-background/75 p-2 font-mono text-[11px]">
            {rows.map((entry, idx) => {
              const field = formatCellValue(entry.field ?? entry.path ?? `#${idx + 1}`);
              const op = typeof entry.operation === "string" ? `[${entry.operation}] ` : "";
              const before = entry.before ?? entry.observed;
              const after = entry.after ?? entry.proposed;
              return (
                <div key={`${field}:${op}${formatCellValue(after)}`} className="break-all">
                  <span className="text-muted-foreground">
                    {op}
                    {field}:{" "}
                  </span>
                  <span className="line-through opacity-60">{formatCellValue(before)}</span>
                  {" → "}
                  <span className="font-semibold text-foreground">{formatCellValue(after)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  },
});

const RecoveryCard = defineComponent({
  name: "RecoveryCard",
  description:
    "Safety card for ambiguous write outcomes (CLI exit code 7 / `WRITE_OUTCOME_UNKNOWN`). Forbids automatic replay and exposes a one-click read-only verify button.",
  props: z.object({
    title: z.string().optional(),
    message: z.string(),
    recoveryCommand: z.array(z.string()).optional(),
    operationId: z.string().optional(),
    targetUri: z.string().optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const cmdText = props.recoveryCommand?.join(" ") ?? "";
    return (
      <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[12px] text-amber-800 dark:text-amber-200">
        <div className="flex items-center gap-1.5 font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{props.title ?? "写入结果未知（禁止自动重试）"}</span>
        </div>
        <p className="opacity-90">{props.message}</p>
        {cmdText && (
          <pre
            data-text-selectable
            className="overflow-x-auto rounded border border-amber-500/25 bg-background/80 px-2.5 py-1.5 font-mono text-[11px] text-foreground"
          >
            {cmdText}
          </pre>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              ctx.dispatchAction({
                layer: "agent",
                id: `${ctx.cardId}:verify_unknown`,
                actionType: "cli_verify_unknown",
                label: "只读核实",
                params: {
                  operationId: props.operationId,
                  targetUri: props.targetUri,
                  recoveryCommand: props.recoveryCommand,
                },
              })
            }
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            只读核实
          </button>
          {cmdText && (
            <button
              type="button"
              onClick={() => ctx.dispatchAction({ layer: "local", type: "copy", text: cmdText })}
              className="rounded-lg px-2 py-1 text-[11px] text-foreground/80 hover:bg-muted cursor-pointer"
            >
              复制命令
            </button>
          )}
        </div>
      </div>
    );
  },
});

const SchemaForm = defineComponent({
  name: "SchemaForm",
  description:
    "Contract-driven form generated from CLI `inspect` / `explain` field schemas. Supports scalar inputs, enums, booleans, and multi-entity mode selectors (`set`/`add`/`remove`/`clear`).",
  props: z.object({
    operationId: z.string(),
    targetScope: z.string().optional(),
    entityUri: z.string().optional(),
    fields: z.array(
      z.object({
        name: z.string(),
        label: z.string(),
        type: z.enum(["string", "number", "boolean", "enum", "multi_entity"]),
        required: z.boolean().optional(),
        options: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
        defaultValue: z.string().optional(),
      }),
    ),
    previewLabel: z.string().optional(),
    submitLabel: z.string().optional(),
  }),
  component: ({ props }) => {
    const ctx = useOpenUICardContext();
    const isStreaming = useIsStreaming();
    const locked = isStreaming || !ctx.closed || ctx.stale || ctx.expired;

    const handlePreview = () => {
      if (isStreaming || !ctx.closed) return;
      ctx.dispatchAction({
        layer: "agent",
        id: `${ctx.cardId}:preview:${props.operationId}`,
        actionType: "cli_preview_form",
        label: props.previewLabel ?? "预览 Diff",
        params: { operationId: props.operationId, entityUri: props.entityUri },
        formState: ctx.getDirtyFields(),
      });
    };

    const handleSubmit = () => {
      if (locked) return;
      ctx.dispatchAction({
        layer: "rpc",
        type: "action.runUi",
        actionId: deriveCardActionId({
          cardId: ctx.cardId,
          operationId: props.operationId,
          actionType: props.operationId,
          label: props.submitLabel ?? "提交变更",
        }),
        cardId: ctx.cardId,
        operationId: props.operationId,
        targetScope: props.targetScope,
        entityUris: props.entityUri ? [props.entityUri, ...ctx.entityUris] : ctx.entityUris,
        expectedPreimageHash: ctx.expectedPreimageHash,
        label: props.submitLabel ?? "提交变更",
        isWrite: true,
        cardClosed: ctx.closed,
        cardStale: ctx.stale,
        cardExpired: ctx.expired,
        params: ctx.getDirtyFields(),
      });
    };

    return (
      <div className="space-y-2.5 rounded-lg border border-border/60 bg-muted/20 p-3 text-[12px]">
        {props.fields.map((field) => {
          const val = ctx.getField(field.name);
          const modeKey = `__mode:${field.name}`;
          const modeVal = (ctx.getField(modeKey) as string | undefined) ?? "set";
          return (
            <div key={field.name} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  className="font-medium text-foreground/90"
                  htmlFor={`sf-${ctx.cardId}-${field.name}`}
                >
                  {field.label}
                  {field.required ? <span className="ml-0.5 text-red-500">*</span> : null}
                </label>
                {field.type === "multi_entity" && (
                  <select
                    aria-label={`${field.label} 更新模式`}
                    value={modeVal}
                    disabled={locked}
                    onChange={(e) => ctx.setField(modeKey, e.target.value)}
                    className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                  >
                    <option value="set">set</option>
                    <option value="add">add</option>
                    <option value="remove">remove</option>
                    <option value="clear">clear</option>
                  </select>
                )}
              </div>
              {field.type === "boolean" ? (
                <input
                  id={`sf-${ctx.cardId}-${field.name}`}
                  type="checkbox"
                  checked={Boolean(val)}
                  disabled={locked}
                  onChange={(e) => ctx.setField(field.name, e.target.checked)}
                  className="h-4 w-4 rounded border-border"
                />
              ) : field.type === "enum" ? (
                <select
                  id={`sf-${ctx.cardId}-${field.name}`}
                  value={typeof val === "string" ? val : (field.defaultValue ?? "")}
                  disabled={locked}
                  onChange={(e) => ctx.setField(field.name, e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-[12px] text-foreground outline-none focus:border-ring disabled:opacity-50"
                >
                  <option value="">请选择...</option>
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={`sf-${ctx.cardId}-${field.name}`}
                  type={field.type === "number" ? "number" : "text"}
                  value={
                    typeof val === "string" || typeof val === "number"
                      ? String(val)
                      : (field.defaultValue ?? "")
                  }
                  placeholder={field.type === "multi_entity" ? "Type/ID, Type/ID" : undefined}
                  disabled={locked || (field.type === "multi_entity" && modeVal === "clear")}
                  onChange={(e) =>
                    ctx.setField(
                      field.name,
                      field.type === "number" ? Number(e.target.value) : e.target.value,
                    )
                  }
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-[12px] text-foreground outline-none focus:border-ring disabled:opacity-50"
                />
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={isStreaming || !ctx.closed}
            onClick={handlePreview}
            className="rounded-lg border border-border bg-background px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-muted disabled:opacity-50 cursor-pointer"
          >
            {props.previewLabel ?? "预览 Diff"}
          </button>
          <button
            type="button"
            disabled={locked}
            onClick={handleSubmit}
            className="rounded-lg bg-foreground px-3 py-1.5 text-[12px] font-medium text-background hover:bg-foreground/90 disabled:opacity-50 cursor-pointer"
          >
            {props.submitLabel ?? "提交变更"}
          </button>
        </div>
      </div>
    );
  },
});

const Callout = defineComponent({
  name: "Callout",
  description: "Inline status notice banner.",
  props: z.object({
    tone: z.enum(["info", "warning", "error", "success"]).optional(),
    title: z.string().optional(),
    body: z.string(),
  }),
  component: ({ props }) => {
    const tone = props.tone ?? "info";
    const Icon =
      tone === "success"
        ? CheckCircle2
        : tone === "warning"
          ? AlertTriangle
          : tone === "error"
            ? XCircle
            : Info;
    return (
      <div
        className={cn(
          "flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px]",
          tone === "success" &&
            "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
          tone === "warning" &&
            "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
          tone === "error" && "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
          tone === "info" && "border-border/70 bg-muted/40 text-foreground/85",
        )}
      >
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <div className="min-w-0">
          {props.title && <div className="font-medium">{props.title}</div>}
          <div className="opacity-90">{props.body}</div>
        </div>
      </div>
    );
  },
});

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

export const cocoOpenUILibrary = createLibrary({
  root: "Card",
  components: [
    Card,
    KvList,
    DataTable,
    SummaryChart,
    DiffCard,
    RecoveryCard,
    SchemaForm,
    Form,
    TextField,
    SelectField,
    ActionBar,
    ActionButton,
    Callout,
  ],
  actions: [cocoRpcAction, cocoAgentAction],
});

const CORE_COMPONENT_NAMES = new Set(Object.keys(cocoOpenUILibrary.components));
const CORE_ACTION_NAMES = new Set(Object.keys(cocoOpenUILibrary.actions ?? {}));

type ExtensionAction = DefinedAction<never, string>;
type ExtensionEntry = {
  component: DefinedComponent;
  slots?: string[];
  ownerId?: string;
};

const extraComponents = new Map<string, ExtensionEntry>();
const extraActions = new Map<string, { action: ExtensionAction; ownerId?: string }>();
const libraryListeners = new Set<() => void>();
let libraryVersion = 0;
let activeLibrary: Library = cocoOpenUILibrary;

function rebuildActiveLibrary(): void {
  const components = [...extraComponents.values()].map((e) =>
    e.slots && e.slots.length > 0 ? { component: e.component, slots: e.slots } : e.component,
  );
  const actions = [...extraActions.values()].map((e) => e.action);
  activeLibrary =
    components.length === 0 && actions.length === 0
      ? cocoOpenUILibrary
      : cocoOpenUILibrary.extend({
          ...(components.length > 0 ? { components: { add: components } } : {}),
          ...(actions.length > 0 ? { actions: { add: actions } } : {}),
        });
  libraryVersion += 1;
  for (const listener of libraryListeners) listener();
}

export function registerOpenUIComponent(
  component: DefinedComponent,
  options?: { ownerId?: string; slots?: string[] },
): void {
  if (CORE_COMPONENT_NAMES.has(component.name)) {
    throw new Error(`Cannot override built-in OpenUI component "${component.name}"`);
  }
  extraComponents.set(component.name, {
    component,
    slots: options?.slots,
    ownerId: options?.ownerId,
  });
  rebuildActiveLibrary();
}

export function registerOpenUIAction(
  action: ExtensionAction,
  options?: { ownerId?: string },
): void {
  if (CORE_ACTION_NAMES.has(action.name)) {
    throw new Error(`Cannot override built-in OpenUI action "${action.name}"`);
  }
  extraActions.set(action.name, { action, ownerId: options?.ownerId });
  rebuildActiveLibrary();
}

export function unregisterOpenUIByOwner(ownerId: string): number {
  let count = 0;
  for (const [name, entry] of extraComponents.entries()) {
    if (entry.ownerId === ownerId) {
      extraComponents.delete(name);
      count += 1;
    }
  }
  for (const [name, entry] of extraActions.entries()) {
    if (entry.ownerId === ownerId) {
      extraActions.delete(name);
      count += 1;
    }
  }
  if (count > 0) rebuildActiveLibrary();
  return count;
}

export function getActiveOpenUILibrary(): Library {
  return activeLibrary;
}

export function subscribeOpenUILibrary(listener: () => void): () => void {
  libraryListeners.add(listener);
  return () => libraryListeners.delete(listener);
}

export function getOpenUILibraryVersion(): number {
  return libraryVersion;
}

export const COCO_OPENUI_SYSTEM_PROMPT = cocoOpenUILibrary.prompt({
  preamble:
    "Emit structured UI inside ```openui fenced blocks only when tables, charts, schemas, diffs, forms, or recovery cards add clear value over Markdown. Note: tool outputs with `uiHint.pinned=true` already render automatically from `dataRef`, so avoid re-typing raw rows.",
  additionalRules: [
    "Always assign the top-level card to `root = Card(...)`.",
    "Never copy large row arrays or invent `expectedPreimageHash`, `sourceDataRef`, or entity URIs; pass only authoritative `dataRef` / `operationId` values returned by tools.",
    "Arguments are STRICTLY POSITIONAL (never use `name=value` named arguments); pass `null` to skip optional slots and `[]` or `null` for empty arrays like `entityUris`.",
    'For grouped aggregations use `SummaryChart("title", null, "ref_...", "label", "value", "%")`; for single records use `KvList(null, "ref_...")`; for diffs use `DiffCard(...)`; for unknown write outcomes (exit 7) use `RecoveryCard(...)` and NEVER suggest auto-retrying the write.',
    "Use `SchemaForm` for write inputs so edits follow a two-step preview (`-n --diff`) -> server-checked commit flow.",
    "All write actions are previewed, diffed, and CAS-checked on the server before committing.",
  ],
});
