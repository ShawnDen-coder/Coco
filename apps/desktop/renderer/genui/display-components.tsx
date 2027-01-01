import type { ResponseLayout } from "@coco/plugin-sdk/renderer";
import { defineComponent, useRenderNode } from "@openuidev/react-lang";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { useContext } from "react";
import { z } from "zod/v4";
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
import { PersonBadge } from "@/renderers/person";
import { useOpenUICardContext } from "./card-context";
import { TurnTools } from "./turn-previews";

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

export function createCard(
  getPresentation: (
    name: string,
  ) => { selfFramed?: boolean; responseLayout?: ResponseLayout } | undefined,
) {
  const isSelfFramed = (name: string) => getPresentation(name)?.selfFramed === true;
  return defineComponent({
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
      // A lone navigation link doesn't need a second title, border, or card padding.
      if (!props.subtitle && props.children?.length === 1 && childNames[0] === "OpenView") {
        return (
          <span
            {...(bindSource?.() ?? {})}
            data-ui-component="Card"
            data-ui-owner="builtin"
            data-ui-card-mode="bare-link"
          >
            {renderNode(props.children)}
          </span>
        );
      }
      const summariesOnly =
        childNames.length > 0 &&
        childNames.length === props.children?.length &&
        childNames.every((name) => getPresentation(name)?.responseLayout === "summary");
      const layout = summariesOnly ? (childNames.length === 1 ? "summary" : "metrics") : undefined;
      const hasSelfFramed = childNames.some(isSelfFramed);
      const allSelfFramed = childNames.length > 0 && childNames.every(isSelfFramed);

      if (hasSelfFramed) {
        return (
          <section
            {...(bindSource?.() ?? {})}
            data-frameless="true"
            data-response-layout={layout}
            data-ui-component="Card"
            data-ui-owner="builtin"
            data-ui-card-mode={layout === "metrics" ? "frameless-metrics" : "frameless"}
            className={layout === "metrics" ? "coco-metrics" : "my-2.5 space-y-2.5"}
          >
            {!allSelfFramed && props.subtitle && (
              <p className="px-1 text-footnote text-muted-foreground">{props.subtitle}</p>
            )}
            {renderNode(props.children)}
          </section>
        );
      }

      return (
        <section
          {...(bindSource?.() ?? {})}
          data-response-layout={layout}
          data-ui-component="Card"
          data-ui-owner="builtin"
          data-ui-card-mode={layout === "metrics" ? "metrics" : "standard"}
          className="coco-surface-card my-2.5 overflow-hidden rounded-xl border border-border/80 bg-card/90 p-4"
        >
          <div className="mb-3">
            <h3 className="text-body font-semibold leading-snug text-foreground">{props.title}</h3>
            {props.subtitle && (
              <p className="mt-0.5 text-footnote text-muted-foreground">{props.subtitle}</p>
            )}
          </div>
          <div className={layout === "metrics" ? "coco-metrics" : "space-y-3"}>
            {renderNode(props.children)}
          </div>
        </section>
      );
    },
  });
}

export const KvList = defineComponent({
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

    const dataSource = props.items?.length
      ? "inline"
      : props.dataRef
        ? `dataRef:${props.dataRef}`
        : ctx.sourceDataRef
          ? `card:${ctx.sourceDataRef}`
          : "empty";

    return (
      <div
        className="space-y-2"
        data-ui-component="KvList"
        data-ui-owner="builtin"
        data-ui-data-source={dataSource}
      >
        <SnapshotStatusNotice loading={loading} error={loadError} />
        <KvListView items={items} />
      </div>
    );
  },
});

export const Person = defineComponent({
  name: "Person",
  description:
    "Show a person's display name and optional configured avatar using a known account, never an image URL.",
  props: z.object({ name: z.string(), login: z.string().optional() }),
  component: ({ props }) => <PersonBadge name={props.name} login={props.login} />,
});

export const DataTable = defineComponent({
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
    const tools = useContext(TurnTools);
    const columnFormats = activeDataRef
      ? tools?.find(
          (tool) =>
            tool.dataRef === activeDataRef &&
            tool.status === "completed" &&
            tool.outcome === "confirmed",
        )?.uiHint?.columnFormats
      : undefined;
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

    const dataSource = props.dataRef
      ? `dataRef:${props.dataRef}`
      : ctx.sourceDataRef
        ? `card:${ctx.sourceDataRef}`
        : props.rows?.length
          ? "inline"
          : "empty";

    return (
      <div
        className="min-w-0"
        data-ui-component="DataTable"
        data-ui-owner="builtin"
        data-ui-data-source={dataSource}
      >
        <DataTableView
          key={activeDataRef}
          explore={page && activeDataRef && !loadError ? { label: "查询结果" } : undefined}
          columns={props.columns}
          columnFormats={columnFormats}
          rows={resolvedRows}
          page={page}
          limit={limit}
          offset={offset}
          loading={loading}
          error={loadError}
          onOffsetChange={setOffset}
        />
      </div>
    );
  },
});

export const ActionBar = defineComponent({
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

export const SummaryChart = defineComponent({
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

    const dataSource = props.items?.length
      ? "inline"
      : props.dataRef
        ? `dataRef:${props.dataRef}`
        : ctx.sourceDataRef
          ? `card:${ctx.sourceDataRef}`
          : "empty";

    return (
      <div
        className="space-y-2"
        data-ui-component="SummaryChart"
        data-ui-owner="builtin"
        data-ui-data-source={dataSource}
      >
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

export const DiffCard = defineComponent({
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

    const dataSource = props.changes?.length
      ? "inline"
      : props.dataRef
        ? `dataRef:${props.dataRef}`
        : ctx.sourceDataRef
          ? `card:${ctx.sourceDataRef}`
          : "empty";

    return (
      <div
        className="space-y-2"
        data-ui-component="DiffCard"
        data-ui-owner="builtin"
        data-ui-data-source={dataSource}
      >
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

export const RecoveryCard = defineComponent({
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

export const Callout = defineComponent({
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
          "flex items-start gap-2 rounded-lg border px-3 py-2 text-footnote",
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
