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
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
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
  description: "Compact key-value summary list for displaying entity attributes.",
  props: z.object({
    items: z.array(
      z.object({
        label: z.string(),
        value: z.string(),
      }),
    ),
  }),
  component: ({ props }) => (
    <dl className="grid grid-cols-[minmax(96px,auto)_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-muted/35 p-3 text-[12px]">
      {props.items.map((item) => (
        <div key={`${item.label}:${item.value}`} className="contents">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="min-w-0 break-words font-medium text-foreground">{item.value}</dd>
        </div>
      ))}
    </dl>
  ),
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
                resolvedRows.map((row) => {
                  const rowKey =
                    typeof row.id === "string" || typeof row.id === "number"
                      ? `id:${row.id}`
                      : props.columns.map((c) => formatCellValue(row[c.key])).join("|");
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
    const isStreaming = useIsStreaming();
    useEffect(() => {
      ctx.declareField(props.name, props.defaultValue ?? "");
    }, [ctx.declareField, props.name, props.defaultValue]);
    const raw = ctx.getField(props.name);
    const value = typeof raw === "string" ? raw : (props.defaultValue ?? "");

    return (
      <label className="block space-y-1 text-[12px]">
        <span className="font-medium text-foreground/90">{props.label}</span>
        <input
          type="text"
          value={value}
          placeholder={props.placeholder}
          disabled={isStreaming || !ctx.closed}
          onChange={(e) => ctx.setField(props.name, e.target.value)}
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
    const isStreaming = useIsStreaming();
    const fallback = props.defaultValue ?? props.options[0]?.value ?? "";
    useEffect(() => {
      ctx.declareField(props.name, fallback);
    }, [ctx.declareField, props.name, fallback]);
    const raw = ctx.getField(props.name);
    const value = typeof raw === "string" ? raw : fallback;

    return (
      <label className="block space-y-1 text-[12px]">
        <span className="font-medium text-foreground/90">{props.label}</span>
        <select
          value={value}
          disabled={isStreaming || !ctx.closed}
          onChange={(e) => ctx.setField(props.name, e.target.value)}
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
    "Emit structured UI inside ```openui fenced blocks only when tables, forms, cards, or action bars add clear value over Markdown.",
  additionalRules: [
    "Always assign the top-level card to `root = Card(...)`.",
    "Never invent `expectedPreimageHash`, `sourceDataRef`, or entity URIs; copy them strictly from tool outputs.",
    "All write actions are previewed, diffed, and CAS-checked on the server before committing.",
  ],
});
