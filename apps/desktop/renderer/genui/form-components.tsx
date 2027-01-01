import {
  defineComponent,
  FormNameContext,
  useIsStreaming,
  useRenderNode,
} from "@openuidev/react-lang";
import { Loader2 } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { z } from "zod/v4";
import { AppViewButton } from "@/components/AppViewButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NON_REENTRANT_STATUSES } from "@/lib/actions";
import { cn } from "@/lib/utils";
import { buildAgentAction, buildRpcAction, cardActionId, isActionStale } from "./action-builders";
import { useOpenUICardContext } from "./card-context";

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

export const Form = defineComponent({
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

export const TextField = defineComponent({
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
      <div className="block space-y-1 text-footnote">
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
          className="h-8 text-footnote"
        />
      </div>
    );
  },
});

export const SelectField = defineComponent({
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
      <label className="block space-y-1 text-footnote">
        <span className="font-medium text-foreground/90">{props.label}</span>
        <select
          value={value}
          disabled={isStreaming || !ctx.closed}
          onChange={(e) => ctx.setField(fieldKey, e.target.value)}
          className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-footnote text-foreground outline-none focus:border-ring disabled:opacity-50"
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

export const OpenView = defineComponent({
  name: "OpenView",
  description: "Offer a registered app view. Only opens when clicked. Never submits form data.",
  props: z.object({ uri: z.string() }),
  component: ({ props }) => {
    const card = useOpenUICardContext();
    return (
      <AppViewButton
        uri={props.uri}
        linkKind="openui"
        pending={card.isStreaming || !card.closed}
        onAction={card.dispatchAction}
      />
    );
  },
});

function useActionFeedback(fields: Parameters<typeof cardActionId>[1], write = true) {
  const ctx = useOpenUICardContext();
  const state = ctx.actionStates[cardActionId(ctx.cardId, fields)];
  const status = state?.status;
  const result = state?.result;
  const deadline =
    status === "needs_approval" && result && typeof result === "object" && "expiresAt" in result
      ? Date.parse(String(result.expiresAt))
      : Number.NaN;
  const [, refresh] = useState(0);
  useEffect(() => {
    const remaining = deadline - Date.now();
    if (!(remaining > 0)) return;
    const timer = setTimeout(() => refresh((n) => n + 1), remaining + 1);
    return () => clearTimeout(timer);
  }, [deadline]);
  const timedOut = deadline <= Date.now();
  const stale = write && isActionStale(ctx, fields);
  const locked =
    write &&
    (stale ||
      ctx.expired ||
      (status && NON_REENTRANT_STATUSES.has(status)) ||
      (status === "needs_approval" && !timedOut));
  const badge = status ? STATUS_BADGE_MAP[status] : undefined;
  const label =
    stale && !ctx.stale ? "数据已更新，请刷新" : timedOut ? "审批已过期，请重新提交" : badge?.label;
  return {
    locked,
    feedback: label && (
      <span
        role="status"
        className={cn(
          "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-caption",
          badge?.className,
        )}
      >
        {(status === "pending" || status === "in_flight") && (
          <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" />
        )}
        {label}
      </span>
    ),
  };
}

export const ActionButton = defineComponent({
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
    const { locked, feedback } = useActionFeedback(props, isWrite);
    const disabled = (layer !== "local" && (isStreaming || !ctx.closed)) || locked;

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
      ctx.dispatchAction(
        layer === "agent"
          ? buildAgentAction(ctx.cardId, props, dirty)
          : buildRpcAction(ctx, props, dirty),
      );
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
        className="text-footnote"
      >
        <span>{props.label}</span>
        {feedback}
      </Button>
    );
  },
});

export const SchemaForm = defineComponent({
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
    const action = {
      operationId: props.operationId,
      actionType: props.operationId,
      targetScope: props.targetScope,
      label: props.submitLabel ?? "提交变更",
      entityUri: props.entityUri,
    };
    const { locked: blocked, feedback } = useActionFeedback(action);
    const locked = isStreaming || !ctx.closed || blocked;
    function formValues() {
      const fields = { ...ctx.getDirtyFields() };
      // Clearing a numeric input means absent, not zero or an implicit null write.
      for (const field of props.fields)
        if (field.type === "number" && fields[field.name] === "") delete fields[field.name];
      return fields;
    }

    const handlePreview = () => {
      if (isStreaming || !ctx.closed) return;
      ctx.dispatchAction({
        layer: "agent",
        id: `${ctx.cardId}:preview:${props.operationId}`,
        actionType: "cli_preview_form",
        label: props.previewLabel ?? "预览 Diff",
        params: { operationId: props.operationId, entityUri: props.entityUri },
        formState: formValues(),
      });
    };

    const handleSubmit = () => {
      if (locked) return;
      ctx.dispatchAction(buildRpcAction(ctx, action, formValues()));
    };

    return (
      <div className="space-y-2.5 rounded-lg border border-border/60 bg-muted/20 p-3 text-footnote">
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
                    className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-caption text-foreground"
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
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-footnote text-foreground outline-none focus:border-ring disabled:opacity-50"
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
                      field.type === "number" && e.target.value !== ""
                        ? e.target.valueAsNumber
                        : e.target.value,
                    )
                  }
                  className="h-8 text-footnote"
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
            className="text-footnote"
          >
            {props.previewLabel ?? "预览 Diff"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={locked}
            onClick={handleSubmit}
            className="text-footnote"
          >
            {action.label}
            {feedback}
          </Button>
        </div>
      </div>
    );
  },
});
