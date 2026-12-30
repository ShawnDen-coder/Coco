import {
  type ComponentGroup,
  createLibrary,
  type DefinedAction,
  type DefinedComponent,
  defineAction,
  type Library,
} from "@openuidev/react-lang";
import { z } from "zod/v4";
import { createVersionedNotifier } from "@/lib/owner-registry";
import {
  ActionBar,
  Callout,
  createCard,
  DataTable,
  DiffCard,
  KvList,
  RecoveryCard,
  SummaryChart,
} from "./display-components";
import { ActionButton, Form, SchemaForm, SelectField, TextField } from "./form-components";

const extraComponents = new Map<string, ExtensionEntry>();
const Card = createCard((name) => extraComponents.get(name)?.selfFramed === true);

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
