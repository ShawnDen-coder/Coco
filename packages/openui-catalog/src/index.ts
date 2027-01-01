import { z } from "zod";
export const OPENUI_COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9]{1,63}$/;

export const OpenUIComponentArgSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/),
  type: z.string().trim().min(1).max(80),
  required: z.boolean().optional(),
  description: z.string().trim().max(160).optional(),
});
export type OpenUIComponentArgSpec = z.infer<typeof OpenUIComponentArgSchema>;

export const OpenUIComponentSpecSchema = z.object({
  name: z.string().trim().regex(OPENUI_COMPONENT_NAME_RE, "Component name must be PascalCase"),
  description: z.string().trim().min(1).max(280),
  group: z.string().trim().min(1).max(60).optional(),
  args: z.array(OpenUIComponentArgSchema).max(16),
  example: z.string().trim().min(1).max(400).optional(),
  operations: z.array(z.string().trim().min(1).max(180)).max(32).optional(),
  ownerId: z.string().trim().min(1).max(120).optional(),
});
export type OpenUIComponentCatalogEntry = z.infer<typeof OpenUIComponentSpecSchema>;

export interface OpenUIComponentGroup {
  name: string;
  components: string[];
  notes?: string[];
}

export const OPENUI_CORE_ROOT = "Card";

export const OPENUI_CORE_COMPONENTS: Readonly<Record<string, readonly string[]>> = {
  Card: ["title", "subtitle", "entityUris", "sourceDataRef", "expectedPreimageHash", "children"],
  KvList: ["items", "dataRef"],
  Person: ["name", "login"],
  DataTable: ["columns", "rows", "dataRef", "pageSize"],
  SummaryChart: ["title", "items", "dataRef", "labelField", "valueField", "unit"],
  DiffCard: ["title", "targetUri", "preimageHash", "changes", "dataRef"],
  RecoveryCard: ["title", "message", "recoveryCommand", "operationId", "targetUri"],
  SchemaForm: ["operationId", "targetScope", "entityUri", "fields", "previewLabel", "submitLabel"],
  Form: ["name", "children"],
  TextField: ["name", "label", "placeholder", "defaultValue"],
  SelectField: ["name", "label", "options", "defaultValue"],
  ActionBar: ["children"],
  OpenView: ["uri"],
  ActionButton: [
    "label",
    "actionType",
    "actionId",
    "operationId",
    "targetScope",
    "layer",
    "variant",
    "isWrite",
    "entityUris",
    "expectedPreimageHash",
    "params",
  ],
  Callout: ["tone", "title", "body"],
};

export const OPENUI_CORE_ACTIONS = ["coco_rpc", "coco_agent"] as const;

/**
 * Mirrors `@openuidev/lang-core` `ComponentGroup[]` format so server prompts and
 * client `library.prompt({ componentGroups })` share identical contrastive guidance.
 */
export const OPENUI_CORE_COMPONENT_GROUPS: readonly OpenUIComponentGroup[] = [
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
    components: ["KvList", "Person", "DataTable", "SummaryChart"],
    notes: [
      "Use `KvList` for single records, `DataTable` for multi-row tabular snapshots, and `SummaryChart` for numeric comparisons.",
      "Use `Person(name, login)` for a person with a known account identifier. Never invent an account or supply an avatar URL. DataTable renders person references and formats durations according to explicit column metadata. Pass the original snapshot, never pre-convert its values.",
      "Never pass `null, null` for both `items` and `dataRef` in `SummaryChart`.",
    ],
  },
  {
    name: "变更与恢复",
    components: ["DiffCard", "RecoveryCard"],
    notes: [
      "Use `DiffCard` for dry-run field diffs locked by `preimageHash`.",
      "Use `RecoveryCard` for unknown write outcomes — never auto-retry writes.",
    ],
  },
  {
    name: "交互表单",
    components: ["SchemaForm", "Form", "TextField", "SelectField", "ActionButton", "OpenView"],
    notes: [
      "Use `OpenView(uri)` only within a content card for registered app links, never to submit data. Prefer inline Markdown for navigation alone.",
      "Prefer `SchemaForm` for two-step preview+commit writes driven by operation schemas; use `Form` with `TextField`/`SelectField` + `ActionButton` for custom layouts.",
    ],
  },
];

export const OPENUI_CORE_SIGNATURES: Readonly<Record<string, string>> = {
  Card: "Card(title*: string, subtitle: string, entityUris: array<string>, sourceDataRef: string, expectedPreimageHash: string, children: array)",
  KvList: "KvList(items: array<{label,value}>, dataRef: string)",
  Person: "Person(name*: string, login: string)",
  DataTable:
    "DataTable(columns*: array<{key,label}>, rows: array<object>, dataRef: string, pageSize: number)",
  SummaryChart:
    "SummaryChart(title: string, items: array<{label,value}>, dataRef: string, labelField: string, valueField: string, unit: string)",
  DiffCard:
    "DiffCard(title: string, targetUri: string, preimageHash: string, changes: array<object>, dataRef: string)",
  RecoveryCard:
    "RecoveryCard(title: string, message*: string, recoveryCommand: array<string>, operationId: string, targetUri: string)",
  SchemaForm:
    "SchemaForm(operationId*: string, targetScope: string, entityUri: string, fields*: array<object>, previewLabel: string, submitLabel: string)",
  Form: "Form(name*: string, children: array)",
  TextField: "TextField(name*: string, label*: string, placeholder: string, defaultValue: string)",
  SelectField:
    "SelectField(name*: string, label*: string, options*: array<{label,value}>, defaultValue: string)",
  ActionBar: "ActionBar(children: array)",
  OpenView: "OpenView(uri*: string)",
  ActionButton:
    'ActionButton(label*: string, actionType*: string, actionId: string, operationId: string, targetScope: string, layer: "rpc"|"agent"|"local", variant: "default"|"primary"|"danger", isWrite: boolean, entityUris: array<string>, expectedPreimageHash: string, params: object)',
  Callout: 'Callout(tone: "info"|"warning"|"error"|"success", title: string, body*: string)',
};

export const OPENUI_TOOL_RESULT_GUIDANCE = [
  "Generic query tables (even with `uiHint.pinned=true`) are collapsed under individual tool calls. Never refer to an automatic table above or below.",
  'Summarize the findings. Only when a list or table is part of the requested answer, include a `DataTable` for the relevant final `dataRef`, e.g. tbl = DataTable([{ key: "name", label: "名称" }], null, "ref_123", 15). Use actual column keys and snapshot references. Omit exploratory queries and do not copy raw rows.',
  "When `availableWidgets` are present, compose only relevant plugin widgets. Do not duplicate other pinned cards that already render automatically.",
].join(" ");

export const OPENUI_CORE_PROMPT_EXAMPLES = [
  [
    'root = Card("标题", "副标题", [], "ref_123", null, [chart])',
    'chart = SummaryChart("对比", null, "ref_123", "label", "value", "%")',
  ].join("\n"),
  [
    'root = Card("趋势", null, [], null, null, [chart])',
    'chart = SummaryChart("逐时气温", [{ label: "09:00", value: 14 }, { label: "12:00", value: 20 }], null, null, null, "℃")',
  ].join("\n"),
  ['root = Card("详情", null, [], "ref_456", null, [kv])', 'kv = KvList(null, "ref_456")'].join(
    "\n",
  ),
] as const;

export const CORE_EXAMPLES_BY_NAME: Readonly<Record<string, string>> = {
  Card: 'root = Card("示例卡片", "副标题", [], null, null, [info])\ninfo = Callout("info", "提示", "这是根容器卡片示例")',
  Person: 'root = Card("负责人", null, [], null, null, [person])\nperson = Person("王明")',
  KvList:
    'root = Card("详情", null, [], null, null, [kv])\nkv = KvList([{ label: "状态", value: "正常" }, { label: "版本", value: "0.2.0" }], null)',
  DataTable:
    'root = Card("表格", null, [], null, null, [tbl])\ntbl = DataTable([{ key: "name", label: "名称" }, { key: "status", label: "状态" }], [{ name: "上海", status: "晴" }], null, 5)',
  SummaryChart: OPENUI_CORE_PROMPT_EXAMPLES[1],
  DiffCard:
    'root = Card("变更预览", null, [], null, null, [diff])\ndiff = DiffCard("阈值调整", "city/上海", "a1b2c3d4", [{ field: "maxTempC", before: 35, after: 32 }], null)',
  RecoveryCard:
    'root = Card("待核实", null, [], null, null, [rec])\nrec = RecoveryCard("写入结果未知", "请先执行只读核实，禁止自动重试。", ["weather", "alerts", "--json"], "studio.weather.alerts", "city/上海")',
  Callout:
    'root = Card("通知", null, [], null, null, [note])\nnote = Callout("info", "说明", "这是一条简洁的状态提示。")',
};
