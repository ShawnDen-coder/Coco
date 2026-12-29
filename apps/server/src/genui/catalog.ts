/**
 * Trusted server-side OpenUI core catalog mirroring `apps/web/src/genui/library.tsx`.
 * Keeping the catalog on the server prevents untrusted clients from injecting arbitrary
 * system prompt text; `scripts/check-openui-catalog.test.ts` fails CI on any drift.
 */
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

export function formatCoreOpenUIPrompt(skillNote = ""): string {
  const componentLines = Object.entries(OPENUI_CORE_COMPONENTS).map(
    ([name, props]) => `${name}(${props.join(", ")})`,
  );
  return [
    "[Client Capability] This client renders OpenUI Lang inside ```openui fenced blocks.",
    "Use Markdown for prose and ```openui only when structured cards, tables, charts, diffs, schemas, forms, or recovery cards add clear value. Note: tool outputs with `uiHint.pinned=true` already render automatically from `dataRef` — avoid re-typing raw row arrays.",
    `Available components: ${componentLines.join(", ")}.`,
    `Available custom actions: ${OPENUI_CORE_ACTIONS.join(", ")}.`,
    `Rules: root statement must assign \`root = ${OPENUI_CORE_ROOT}(...)\`; never copy large row arrays or fabricate \`expectedPreimageHash\` / \`sourceDataRef\` — pass authoritative \`dataRef\` / \`operationId\` from tool outputs; use \`SummaryChart(dataRef=...)\` for grouped stats, \`KvList(dataRef=...)\` for single records, \`DiffCard\` for dry-run diffs, \`SchemaForm\` for two-step write forms, and \`RecoveryCard\` for exit-7 unknown outcomes (never auto-retry writes); write actions are always previewed and verified server-side.`,
    skillNote,
  ]
    .filter(Boolean)
    .join("\n");
}
