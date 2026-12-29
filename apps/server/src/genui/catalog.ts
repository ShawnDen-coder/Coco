import { z } from "zod";

/**
 * Trusted server-side OpenUI core catalog mirroring `apps/web/src/genui/library.tsx`.
 * Keeping the catalog on the server prevents untrusted clients from injecting arbitrary
 * system prompt text; `scripts/check-openui-catalog.test.ts` fails CI on any drift.
 */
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
  DataTable: ["columns", "rows", "dataRef", "pageSize"],
  SummaryChart: ["title", "items", "dataRef", "labelField", "valueField", "unit"],
  DiffCard: ["title", "targetUri", "preimageHash", "changes", "dataRef"],
  RecoveryCard: ["title", "message", "recoveryCommand", "operationId", "targetUri"],
  SchemaForm: ["operationId", "targetScope", "entityUri", "fields", "previewLabel", "submitLabel"],
  Form: ["name", "children"],
  TextField: ["name", "label", "placeholder", "defaultValue"],
  SelectField: ["name", "label", "options", "defaultValue"],
  ActionBar: ["children"],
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

export const OPENUI_CORE_ACTIONS: readonly string[] = ["coco_rpc", "coco_agent"];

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

const OPENUI_CORE_SIGNATURES: Readonly<Record<string, string>> = {
  Card: "Card(title*: string, subtitle: string, entityUris: array<string>, sourceDataRef: string, expectedPreimageHash: string, children: array)",
  KvList: "KvList(items: array<{label,value}>, dataRef: string)",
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
  ActionButton:
    'ActionButton(label*: string, actionType*: string, actionId: string, operationId: string, targetScope: string, layer: "rpc"|"agent"|"local", variant: "default"|"primary"|"danger", isWrite: boolean, entityUris: array<string>, expectedPreimageHash: string, params: object)',
  Callout: 'Callout(tone: "info"|"warning"|"error"|"success", title: string, body*: string)',
};

export const OPENUI_CORE_PROMPT_EXAMPLES: readonly string[] = [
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
];

export function formatOpenUIComponentSignature(entry: OpenUIComponentCatalogEntry): string {
  const args = entry.args
    .map((arg) => `${arg.name}${arg.required ? "*" : ""}: ${arg.type}`)
    .join(", ");
  return `${entry.name}(${args})`;
}

function formatPluginComponentGroups(
  extensionComponents: readonly OpenUIComponentCatalogEntry[],
): string[] {
  if (extensionComponents.length === 0) return [];
  const byOwnerAndGroup = new Map<string, OpenUIComponentCatalogEntry[]>();
  for (const entry of extensionComponents) {
    const owner = entry.ownerId ?? "plugin";
    const group = entry.group ?? "通用部件";
    const key = `${owner} · ${group}`;
    const list = byOwnerAndGroup.get(key) ?? [];
    list.push(entry);
    byOwnerAndGroup.set(key, list);
  }
  const lines: string[] = [
    "[Plugin OpenUI Components] Active plugins contribute these strictly positional composable widgets grouped by plugin and purpose. When answering a question served by one of these plugins (also listed as `availableWidgets` in tool receipts), DO emit a focused ```openui block placing ONLY the minimal part(s) matching the user's question inside `Card(..., [...])` — e.g. pick 1–2 targeted widgets instead of dumping every panel. Write only 1–3 concise takeaway sentences in Markdown; do NOT reproduce the same rows as a Markdown table or bullet list, and do NOT re-call the same read tool with identical arguments in one turn:",
  ];
  for (const [groupLabel, entries] of byOwnerAndGroup.entries()) {
    lines.push(`Group [${groupLabel}]:`);
    for (const entry of entries) {
      const argNotes = entry.args
        .filter((arg) => Boolean(arg.description))
        .map((arg) => `${arg.name}=${arg.description}`)
        .join("; ");
      const argSuffix = argNotes ? ` (args: ${argNotes})` : "";
      lines.push(`- ${formatOpenUIComponentSignature(entry)} — ${entry.description}${argSuffix}`);
    }
  }
  const examples = extensionComponents
    .map((entry) => entry.example)
    .filter((ex): ex is string => Boolean(ex))
    .slice(0, 6);
  if (examples.length > 0) {
    lines.push(`Plugin positional examples:\n${examples.join("\n---\n")}`);
  }
  return lines;
}

export function formatCoreOpenUIPrompt(
  skillNote = "",
  extensionComponents: readonly OpenUIComponentCatalogEntry[] = [],
): string {
  const coreGroupLines = OPENUI_CORE_COMPONENT_GROUPS.map((group) => {
    const sigs = group.components.map(
      (name) =>
        OPENUI_CORE_SIGNATURES[name] ?? `${name}(${OPENUI_CORE_COMPONENTS[name]?.join(", ")})`,
    );
    const note = group.notes?.join(" ") ?? "";
    return `${group.name}: ${sigs.join("; ")}.${note ? ` (${note})` : ""}`;
  });
  const hasPluginWidgets = extensionComponents.length > 0;
  const pluginLines = formatPluginComponentGroups(extensionComponents);
  const pinnedPolicyNote = hasPluginWidgets
    ? "Tool outputs with `availableWidgets` expect you to compose ONLY the relevant plugin OpenUI component(s) inside ```openui (the host suppresses the fallback widget once you do). For `uiHint.pinned=true` outputs with NO matching plugin OpenUI components, do NOT wrap the same `dataRef` in a redundant generic `Card` / `KvList` / `DataTable` or re-type raw rows unless adding a cross-tool synthesis or write form."
    : "Note: tool outputs with `uiHint.pinned=true` already render automatically in the conversation — do NOT wrap the same `dataRef` in a redundant `openui` `Card` / `KvList` / `DataTable` or re-type raw rows unless adding a new cross-tool synthesis or presenting a write form.";
  return [
    "[Client Capability] This client renders OpenUI Lang inside ```openui fenced blocks.",
    `Use Markdown for prose and \`\`\`openui when structured cards, tables, charts, diffs, schemas, forms, recovery cards, or plugin composable widgets add clear value. ${pinnedPolicyNote}`,
    "CRITICAL SYNTAX: Put ```openui alone on its own line, then write ONE OpenUI statement per line, then put the closing ``` alone on its own line (never inline after ```openui). Arguments are STRICTLY POSITIONAL (never use `name=value` named arguments and never wrap args in `{...}`). Use `null` to skip optional slots; `*` marks required fields that cannot be `null`; array fields like `entityUris` and `children` must be `[...]` or `null` (never a string).",
    `Core Component Groups:\n${coreGroupLines.join("\n")}`,
    `Available custom actions: ${OPENUI_CORE_ACTIONS.join(", ")}.`,
    `Valid positional examples:\n${OPENUI_CORE_PROMPT_EXAMPLES.join("\n---\n")}`,
    `Rules: root statement must assign \`root = ${OPENUI_CORE_ROOT}(...)\`; never copy large row arrays or fabricate \`expectedPreimageHash\` / \`sourceDataRef\` — pass authoritative \`dataRef\` / \`operationId\` from tool outputs; in \`SummaryChart\`, never pass \`null, null\` for both \`items\` and \`dataRef\` (pass inline \`[{ label, value }, ...]\` when no \`dataRef\` exists); use \`KvList\` for single records, \`DiffCard\` for dry-run diffs, \`SchemaForm\` for two-step write forms, and \`RecoveryCard\` for exit-7 unknown outcomes (never auto-retry writes); write actions are always previewed and verified server-side.`,
    ...pluginLines,
    skillNote,
  ]
    .filter(Boolean)
    .join("\n");
}
