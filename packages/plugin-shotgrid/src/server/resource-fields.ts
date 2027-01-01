import type { ResourceField, ResourceRecord, ResourceSchema } from "@coco/plugin-sdk/runtime";
import { ENTITY_NAME_RE } from "../contract.js";
import { isPositiveInt } from "./input.js";

// Reviewed project-bound types only. Site-wide records and non-project custom
// entities cannot be secured with a Project filter.
export function projectEntity(name: string) {
  return /^(Task|Shot|Asset|Version|Sequence|CustomEntity[0-9]+)$/.test(name);
}

export const titleKey = "recordTitle";
export const fieldNames = [
  "content",
  "code",
  "sg_status_list",
  "due_date",
  "duration",
  "task_assignees",
  "entity",
];
export interface FieldDetail {
  entity: string;
  name: string;
  label: string;
  type: string;
  visible: boolean | null;
  readable: boolean | null;
  required: boolean | null;
  constraints: { validTypes?: string[]; validValues?: string[] };
}
export function displayLabel(raw: unknown, fallback: string) {
  return typeof raw === "string" &&
    raw.trim() &&
    raw.length <= 120 &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(raw)
    ? raw.trim()
    : fallback;
}

function resourceField(detail: FieldDetail): ResourceField | undefined {
  // The CLI can report null when readable is absent. This does not authorize
  // a value: find must still return the field for this authenticated user.
  if (detail.visible !== true || (detail.readable !== true && detail.readable !== null)) return;
  const base = {
    label: displayLabel(detail.label, detail.name),
    nullable: detail.required !== true,
  };
  switch (detail.type) {
    case "text":
    case "date":
    case "checkbox":
    case "number":
      return { ...base, type: detail.type === "checkbox" ? "boolean" : detail.type };
    case "duration":
      return { ...base, type: "duration", minutesPerWorkday: 480 };
    case "status_list":
    case "list": {
      const options = detail.constraints.validValues;
      if (
        !Array.isArray(options) ||
        !options.length ||
        options.length > 100 ||
        new Set(options).size !== options.length ||
        !options.every((v) => displayLabel(v, "") === v && v)
      )
        return;
      return { ...base, type: "enum", options: options.map((value) => ({ value, label: value })) };
    }
    case "entity":
    case "multi_entity": {
      const types = detail.constraints.validTypes;
      if (
        !Array.isArray(types) ||
        !types.length ||
        !types.every((t) => typeof t === "string" && ENTITY_NAME_RE.test(t) && t.length <= 64)
      )
        return;
      const multiple = detail.type === "multi_entity";
      if (types.every((t) => t === "HumanUser")) return { ...base, type: "person", multiple };
      return {
        ...base,
        type: "reference",
        multiple,
        resourceKey: types.length === 1 ? (types[0] as string) : "LinkedEntity",
      };
    }
  }
}

export function describeFields(entity: ResourceSchema["entity"], details: FieldDetail[]) {
  const fields: ResourceSchema["fields"] = {
    [titleKey]: { identity: titleKey, field: { type: "text", label: "记录" } },
  };
  for (const d of details) {
    const field = resourceField(d);
    if (field) fields[d.name] = { identity: `${d.name}:${d.type}`, field };
  }
  return { entity, fields, titleField: titleKey };
}

type Link = { type: string; id: number; name?: string };
export type RecordData = Record<string, unknown> & Link & { project?: Link };
function relation(value: unknown, allowed: string[]) {
  const link = value as Link | null;
  if (!link || !allowed.includes(link.type) || !isPositiveInt(link.id)) return;
  const id = `${link.type}-${link.id}`;
  return { id, label: displayLabel(link.name, `${link.type} #${link.id}`) };
}
export function projectRecord(
  row: RecordData,
  entity: string,
  scope: string,
  details: FieldDetail[],
): ResourceRecord {
  if (
    row.type !== entity ||
    !isPositiveInt(row.id) ||
    row.project?.type !== "Project" ||
    !isPositiveInt(row.project.id) ||
    String(row.project.id) !== scope
  )
    throw Error("记录不属于当前项目或实体");
  const values: Record<string, unknown> = { [titleKey]: `${entity} #${row.id}` };
  for (const d of details) {
    if (!Object.hasOwn(row, d.name)) continue;
    const raw = row[d.name];
    if (raw !== null && (d.type === "multi_entity" || d.type === "entity")) {
      const types = d.constraints.validTypes ?? [];
      if (d.type === "multi_entity" && Array.isArray(raw)) {
        const links = raw.map((item) => relation(item, types));
        if (links.every(Boolean)) values[d.name] = links;
      } else if (d.type === "entity") {
        const link = relation(raw, types);
        if (link) values[d.name] = link;
      }
    } else if (raw === null || ["string", "number", "boolean"].includes(typeof raw))
      values[d.name] = raw;
  }
  return { type: entity, id: String(row.id), scope, values };
}
