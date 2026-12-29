/**
 * Trusted server-side OpenUI core catalog mirroring `apps/web/src/genui/library.tsx`.
 * Keeping the catalog on the server prevents untrusted clients from injecting arbitrary
 * system prompt text; `scripts/check-openui-catalog.test.ts` fails CI on any drift.
 */
export const OPENUI_CORE_ROOT = "Card";

export const OPENUI_CORE_COMPONENTS: Readonly<Record<string, readonly string[]>> = {
  Card: ["title", "subtitle", "entityUris", "sourceDataRef", "expectedPreimageHash", "children"],
  KvList: ["items"],
  DataTable: ["columns", "rows", "dataRef", "pageSize"],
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
    "Use Markdown for prose and ```openui only when structured cards, tables, forms, or action bars add clear value.",
    `Available components: ${componentLines.join(", ")}.`,
    `Available custom actions: ${OPENUI_CORE_ACTIONS.join(", ")}.`,
    `Rules: root statement must assign \`root = ${OPENUI_CORE_ROOT}(...)\`; never fabricate \`expectedPreimageHash\` or \`sourceDataRef\` — copy them strictly from tool outputs; write actions are always previewed and verified server-side.`,
    skillNote,
  ]
    .filter(Boolean)
    .join("\n");
}
