import {
  type ComponentGroup,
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
import { useContext, useEffect } from "react";
import { z } from "zod/v4";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NON_REENTRANT_STATUSES } from "@/lib/actions";
import { createVersionedNotifier } from "@/lib/owner-registry";
import { cn } from "@/lib/utils";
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
} from "@/renderers/data-views";
import { deriveCardActionId, useOpenUICardContext } from "./card-context";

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

function extractChildTypeNames(children: unknown): string[] {
  if (!Array.isArray(children)) return [];
  const names: string[] = [];
  for (const child of children) {
    if (child && typeof child === "object") {
      const rec = child as Record<string, unknown>;
      if (typeof rec.typeName === "string") names.push(rec.typeName);
    }
  }
  return names;
}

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
    const childNames = extractChildTypeNames(props.children);
    const hasSelfFramed = childNames.some((name) => extraComponents.get(name)?.selfFramed === true);
    const allSelfFramed =
      childNames.length > 0 &&
      childNames.every((name) => extraComponents.get(name)?.selfFramed === true);

    if (hasSelfFramed) {
      return (
        <section {...(bindSource?.() ?? {})} data-frameless="true" className="my-2.5 space-y-2.5">
          {!allSelfFramed && props.subtitle && (
            <p className="px-1 text-[12px] text-muted-foreground">{props.subtitle}</p>
          )}
          {renderNode(props.children)}
        </section>
      );
    }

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
    const activeDataRef = props.dataRef ?? (props.items?.length ? undefined : ctx.sourceDataRef);
    const {
      page,
      loading,
      error: loadError,
    } = useDataSnapshot(activeDataRef, {
      limit: 1,
      expiredMessage: "数据快照已过期（只读）",
      onExpired: ctx.markExpired,
    });
    const loaded =
      page?.data && typeof page.data === "object" && !Array.isArray(page.data)
        ? (page.data as Record<string, unknown>)
        : null;

    const items =
      props.items && props.items.length > 0
        ? props.items
        : loaded
          ? Object.entries(loaded)
              .slice(0, 24)
              .map(([label, val]) => ({ label, value: formatCell(val) }))
          : [];

    return (
      <div className="space-y-2">
        <SnapshotStatusNotice loading={loading} error={loadError} />
        <KvListView items={items} />
      </div>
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
    const limit = props.pageSize ?? 20;
    const activeDataRef = props.dataRef ?? ctx.sourceDataRef;
    const {
      page,
      loading,
      error: loadError,
      offset,
      setOffset,
    } = useDataSnapshot(activeDataRef, {
      limit,
      expiredMessage: "数据快照已过期（只读）",
      onExpired: ctx.markExpired,
    });
    const resolvedRows =
      page && Array.isArray(page.data) ? asRecordArray(page.data) : (props.rows ?? []);

    return (
      <DataTableView
        columns={props.columns}
        rows={resolvedRows}
        page={page}
        limit={limit}
        offset={offset}
        loading={loading}
        error={loadError}
        onOffsetChange={setOffset}
      />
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

    const inputId = `tf-${ctx.cardId}-${fieldKey}`;
    return (
      <div className="block space-y-1 text-[12px]">
        <label htmlFor={inputId} className="block font-medium text-foreground/90">
          {props.label}
        </label>
        <Input
          id={inputId}
          type="text"
          value={value}
          placeholder={props.placeholder}
          disabled={isStreaming || !ctx.closed}
          onChange={(e) => ctx.setField(fieldKey, e.target.value)}
          className="h-8 text-[12px]"
        />
      </div>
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
      <Button
        type="button"
        size="sm"
        variant={
          props.variant === "primary"
            ? "primary"
            : props.variant === "danger"
              ? "destructive"
              : "outline"
        }
        disabled={disabled}
        onClick={handleClick}
        className="text-[12px]"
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
      </Button>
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
    const activeDataRef = props.dataRef ?? (props.items?.length ? undefined : ctx.sourceDataRef);
    const {
      page,
      loading,
      error: loadError,
    } = useDataSnapshot(activeDataRef, {
      limit: 50,
      expiredMessage: "数据快照已过期（只读）",
      onExpired: ctx.markExpired,
    });
    const remoteItems = asRecordArray(page?.data).map((row) => {
      const lKey = props.labelField ?? Object.keys(row)[0] ?? "label";
      const vKey =
        props.valueField ?? Object.keys(row).find((k) => typeof row[k] === "number") ?? "value";
      return { label: formatCell(row[lKey]), value: Number(row[vKey] ?? 0) || 0 };
    });
    const items = props.items && props.items.length > 0 ? props.items : remoteItems;

    return (
      <div className="space-y-2">
        <SnapshotStatusNotice loading={loading} error={loadError} />
        <BarChartView
          title={props.title}
          items={items}
          unit={props.unit}
          onSelectItem={(item) =>
            ctx.dispatchAction({
              layer: "agent",
              id: `${ctx.cardId}:chart:${item.label}`,
              actionType: "cli_drill_group",
              label: `查看 ${item.label}`,
              params: { label: item.label, value: item.value },
            })
          }
        />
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
    const activeDataRef = props.dataRef ?? (props.changes?.length ? undefined : ctx.sourceDataRef);
    const {
      page,
      loading,
      error: loadError,
    } = useDataSnapshot(activeDataRef, {
      limit: 50,
      expiredMessage: "数据快照已过期（只读）",
      onExpired: ctx.markExpired,
    });
    const rows =
      props.changes && props.changes.length > 0
        ? (props.changes as Array<Record<string, unknown>>)
        : asRecordArray(page?.data);

    return (
      <div className="space-y-2">
        <SnapshotStatusNotice loading={loading} error={loadError} />
        <DiffListView
          title={props.title ?? props.targetUri ?? "变更预览"}
          hash={props.preimageHash ?? ctx.expectedPreimageHash}
          rows={rows}
        />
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
    return (
      <RecoveryCardView
        title={props.title ?? "写入结果未知（禁止自动重试）"}
        message={props.message}
        recoveryCommand={props.recoveryCommand}
        onVerify={() =>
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
        onCopy={(text) => ctx.dispatchAction({ layer: "local", type: "copy", text })}
      />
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
                <Input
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
                  className="h-8 text-[12px]"
                />
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isStreaming || !ctx.closed}
            onClick={handlePreview}
            className="text-[12px]"
          >
            {props.previewLabel ?? "预览 Diff"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={locked}
            onClick={handleSubmit}
            className="text-[12px]"
          >
            {props.submitLabel ?? "提交变更"}
          </Button>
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

export const OPENUI_CORE_COMPONENT_GROUPS: readonly ComponentGroup[] = [
  {
    name: "容器与布局",
    components: ["Card", "ActionBar", "Callout"],
    notes: [
      "`Card` is always the top-level root statement; attach authoritative `entityUris` / `sourceDataRef` / `expectedPreimageHash` when present.",
      "Use `Callout` for concise warnings or status notices, and `ActionBar` to group buttons horizontally.",
    ],
  },
  {
    name: "数据展示",
    components: ["KvList", "DataTable", "SummaryChart"],
    notes: [
      "Use `KvList` for single records, `DataTable` for multi-row tabular snapshots, and `SummaryChart` for numeric comparisons.",
      "Never pass `null, null` for both `items` and `dataRef` in `SummaryChart`.",
    ],
  },
  {
    name: "变更与恢复",
    components: ["DiffCard", "RecoveryCard"],
    notes: [
      "Use `DiffCard` for dry-run field diffs locked by `preimageHash`.",
      "Use `RecoveryCard` for exit-7 unknown write outcomes — never auto-retry writes.",
    ],
  },
  {
    name: "交互表单",
    components: ["SchemaForm", "Form", "TextField", "SelectField", "ActionButton"],
    notes: [
      "Prefer `SchemaForm` for two-step preview+commit writes driven by operation schemas; use `Form` with `TextField`/`SelectField` + `ActionButton` for custom layouts.",
    ],
  },
];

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
  componentGroups: [...OPENUI_CORE_COMPONENT_GROUPS],
  actions: [cocoRpcAction, cocoAgentAction],
});

const CORE_COMPONENT_NAMES = new Set(Object.keys(cocoOpenUILibrary.components));
const CORE_ACTION_NAMES = new Set(Object.keys(cocoOpenUILibrary.actions ?? {}));

type ExtensionAction = DefinedAction<never, string>;
type ExtensionEntry = {
  component: DefinedComponent;
  slots?: string[];
  ownerId?: string;
  selfFramed?: boolean;
  group?: string;
  example?: string;
};

export interface OpenUICatalogArgMeta {
  name: string;
  type: string;
  required: boolean;
  description?: string;
}

export interface OpenUICatalogEntryMeta {
  name: string;
  description: string;
  ownerId: string;
  isBuiltin: boolean;
  group: string;
  selfFramed: boolean;
  example?: string;
  args: OpenUICatalogArgMeta[];
}

const CORE_GROUP_BY_NAME = new Map<string, string>(
  OPENUI_CORE_COMPONENT_GROUPS.flatMap((group) =>
    group.components.map((name) => [name, group.name] as const),
  ),
);

const CORE_EXAMPLES_BY_NAME: Readonly<Record<string, string>> = {
  Card: 'root = Card("示例卡片", "副标题", [], null, null, [info])\ninfo = Callout("info", "提示", "这是根容器卡片示例")',
  KvList:
    'root = Card("详情", null, [], null, null, [kv])\nkv = KvList([{ label: "状态", value: "正常" }, { label: "版本", value: "0.2.0" }], null)',
  DataTable:
    'root = Card("表格", null, [], null, null, [tbl])\ntbl = DataTable([{ key: "name", label: "名称" }, { key: "status", label: "状态" }], [{ name: "上海", status: "晴" }], null, 5)',
  SummaryChart:
    'root = Card("趋势", null, [], null, null, [chart])\nchart = SummaryChart("逐时气温", [{ label: "09:00", value: 14 }, { label: "12:00", value: 20 }], null, null, null, "℃")',
  DiffCard:
    'root = Card("变更预览", null, [], null, null, [diff])\ndiff = DiffCard("阈值调整", "city/上海", "a1b2c3d4", [{ field: "maxTempC", before: 35, after: 32 }], null)',
  RecoveryCard:
    'root = Card("待核实", null, [], null, null, [rec])\nrec = RecoveryCard("写入结果未知", "请先执行只读核实，禁止自动重试。", ["weather", "alerts", "--json"], "studio.weather.alerts", "city/上海")',
  Callout:
    'root = Card("通知", null, [], null, null, [note])\nnote = Callout("info", "说明", "这是一条简洁的状态提示。")',
};

const extraComponents = new Map<string, ExtensionEntry>();
const extraActions = new Map<string, { action: ExtensionAction; ownerId?: string }>();
const libraryNotifier = createVersionedNotifier();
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
  libraryNotifier.notify();
}

export function registerOpenUIComponent(
  component: DefinedComponent,
  options?: {
    ownerId?: string;
    slots?: string[];
    selfFramed?: boolean;
    group?: string;
    example?: string;
  },
): void {
  if (CORE_COMPONENT_NAMES.has(component.name)) {
    throw new Error(`Cannot override built-in OpenUI component "${component.name}"`);
  }
  extraComponents.set(component.name, {
    component,
    slots: options?.slots,
    ownerId: options?.ownerId,
    selfFramed: options?.selfFramed,
    group: options?.group,
    example: options?.example,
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

export function listOpenUIComponentNamesByOwner(ownerId: string): string[] {
  const names: string[] = [];
  for (const [name, entry] of extraComponents.entries()) {
    if (entry.ownerId === ownerId) names.push(name);
  }
  return names;
}

function readSchemaArgType(propSchema: unknown): string {
  if (!propSchema || typeof propSchema !== "object") return "unknown";
  const rec = propSchema as Record<string, unknown>;
  if (typeof rec.type === "string") return rec.type;
  if (Array.isArray(rec.anyOf)) {
    const types = rec.anyOf
      .map((item) => readSchemaArgType(item))
      .filter((t) => t && t !== "null" && t !== "unknown");
    if (types.length > 0) return [...new Set(types)].join(" | ");
  }
  return "unknown";
}

/**
 * Returns metadata + derived positional arg specs for all active plugin and built-in
 * OpenUI components so the Settings gallery can render grouped previews dynamically.
 */
export function listOpenUIComponentCatalog(): OpenUICatalogEntryMeta[] {
  const jsonSchema = activeLibrary.toJSONSchema() as {
    $defs?: Record<
      string,
      {
        properties?: Record<string, { type?: string; description?: string; anyOf?: unknown[] }>;
        required?: string[];
      }
    >;
  };
  const defs = jsonSchema.$defs ?? {};
  const toArgs = (comp: DefinedComponent): OpenUICatalogArgMeta[] => {
    const def = defs[comp.name];
    const requiredSet = new Set(def?.required ?? []);
    const zodShape = (
      comp.props as { shape?: Record<string, { description?: string }> } | undefined
    )?.shape;
    return Object.entries(def?.properties ?? {}).map(([argName, propSchema]) => ({
      name: argName,
      type: readSchemaArgType(propSchema),
      required: requiredSet.has(argName),
      description:
        typeof propSchema?.description === "string"
          ? propSchema.description
          : typeof zodShape?.[argName]?.description === "string"
            ? zodShape[argName].description
            : undefined,
    }));
  };

  const builtinEntries: OpenUICatalogEntryMeta[] = Object.values(cocoOpenUILibrary.components).map(
    (comp) => ({
      name: comp.name,
      description: comp.description,
      ownerId: "builtin",
      isBuiltin: true,
      group: CORE_GROUP_BY_NAME.get(comp.name) ?? "基础组件",
      selfFramed: false,
      example: CORE_EXAMPLES_BY_NAME[comp.name],
      args: toArgs(comp),
    }),
  );

  const pluginEntries: OpenUICatalogEntryMeta[] = [...extraComponents.values()].map((entry) => ({
    name: entry.component.name,
    description: entry.component.description,
    ownerId: entry.ownerId ?? "plugin",
    isBuiltin: false,
    group: entry.group ?? "通用部件",
    selfFramed: Boolean(entry.selfFramed),
    example: entry.example,
    args: toArgs(entry.component),
  }));

  return [...pluginEntries, ...builtinEntries];
}

export function getActiveOpenUILibrary(): Library {
  return activeLibrary;
}

export function subscribeOpenUILibrary(listener: () => void): () => void {
  return libraryNotifier.subscribe(listener);
}

export function getOpenUILibraryVersion(): number {
  return libraryNotifier.getVersion();
}

export const COCO_OPENUI_SYSTEM_PROMPT = cocoOpenUILibrary.prompt({
  preamble:
    "Emit structured UI inside ```openui fenced blocks (put ```openui alone on its own line, one statement per line, closing ``` alone on its own line) when tables, charts, schemas, diffs, forms, recovery cards, or plugin composable widgets add clear value over Markdown. When a tool receipt lists `availableWidgets`, compose ONLY the minimal plugin widget(s) matching the user's question inside `Card(..., [...])` and keep Markdown to 1–3 concise takeaway sentences without duplicating a Markdown table or bullet list. For `uiHint.pinned=true` outputs with no matching plugin OpenUI components, do NOT wrap the same `dataRef` in a redundant generic `Card` / `KvList` / `DataTable` or re-type raw rows unless adding a cross-tool synthesis or write form.",
  examples: [
    'root = Card("趋势", null, [], null, null, [chart])\nchart = SummaryChart("逐时气温", [{ label: "09:00", value: 14 }, { label: "12:00", value: 20 }], null, null, null, "℃")',
  ],
  additionalRules: [
    "Always assign the top-level card to `root = Card(...)`.",
    "Never copy large row arrays or invent `expectedPreimageHash`, `sourceDataRef`, or entity URIs; pass only authoritative `dataRef` / `operationId` values returned by tools.",
    "Arguments are STRICTLY POSITIONAL (never use `name=value` named arguments); pass `null` to skip optional slots and `[]` or `null` for empty arrays like `entityUris`.",
    'For grouped aggregations use `SummaryChart("title", null, "ref_...", "label", "value", "%")` (or pass inline `[{ label: "09:00", value: 14 }]` when no `dataRef` exists — never pass `null, null` for both `items` and `dataRef`); for single records use `KvList(null, "ref_...")`; for diffs use `DiffCard(...)`; for unknown write outcomes (exit 7) use `RecoveryCard(...)` and NEVER suggest auto-retrying the write.',
    "Use `SchemaForm` for write inputs so edits follow a two-step preview (`-n --diff`) -> server-checked commit flow.",
    "All write actions are previewed, diffed, and CAS-checked on the server before committing.",
  ],
});
