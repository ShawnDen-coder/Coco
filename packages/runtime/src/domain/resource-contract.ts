import type {
  ResourceBinding,
  ResourceField,
  ResourceSchema,
  ResourceSource,
} from "@coco/plugin-sdk/runtime";
import { z } from "zod";
import { AppError } from "../errors.js";
import type { Principal } from "./auth.js";
import type { OperationDefinition } from "./operations.js";
import { pick, type Values } from "./resource-draft.js";

export const resourceKey = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
  .refine((v) => !["constructor", "prototype"].includes(v));
export const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u);
const fieldBase = { label, nullable: z.boolean().optional() };
const date = z.iso.date();
export const field = z.discriminatedUnion("type", [
  z.strictObject({ ...fieldBase, type: z.enum(["text", "date", "number", "boolean"]) }),
  z.strictObject({
    ...fieldBase,
    type: z.literal("duration"),
    minutesPerWorkday: z.int().min(1).max(1440).optional(),
  }),
  z.strictObject({
    ...fieldBase,
    type: z.literal("enum"),
    options: z
      .array(z.strictObject({ value: z.string().min(1).max(128), label }))
      .min(1)
      .max(100)
      .refine((items) => new Set(items.map((i) => i.value)).size === items.length),
  }),
  z.strictObject({ ...fieldBase, type: z.literal("person"), multiple: z.boolean().optional() }),
  z.strictObject({
    ...fieldBase,
    type: z.literal("reference"),
    multiple: z.boolean().optional(),
    resourceKey,
  }),
]);
const keys = z
  .array(resourceKey)
  .min(1)
  .max(64)
  .refine((a) => new Set(a).size === a.length);
const operationId = z.string().min(1).max(160);
export const callback = <T>() => z.custom<T>((v) => typeof v === "function");

export { pick, type Values } from "./resource-draft.js";
export const action = z.strictObject({
  label,
  operation: z.custom<OperationDefinition>((v) => {
    const op = v as OperationDefinition;
    return Boolean(
      op &&
        operationId.safeParse(op.operationId).success &&
        op.hasWrites === true &&
        ["draft_write", "prod_write", "destructive"].includes(op.declaredRiskLevel) &&
        typeof op.preview === "function" &&
        typeof op.execute === "function" &&
        typeof op.inputSchema?.safeParse === "function" &&
        !op.referencedOperationIds?.length &&
        typeof op.description === "string" &&
        typeof op.system === "string",
    );
  }),
  inputs: keys,
  dependsOn: keys.optional(),
  validate: callback<(values: Values) => boolean>().optional(),
  prepareInput: callback<(target: ResourceBinding, input: Values) => unknown>(),
});
const schema = z.strictObject({
  version: z.literal(1),
  key: resourceKey,
  label,
  titleField: resourceKey,
  fields: z.record(resourceKey, field),
  views: z.strictObject({ table: keys.optional(), detail: keys.optional() }).optional(),
  queries: z.strictObject({
    list: z.strictObject({ operationId, rowsKey: resourceKey.optional() }),
    get: z
      .strictObject({
        operationId,
        recordKey: resourceKey.optional(),
        prepareInput: callback<(target: ResourceBinding) => unknown>(),
      })
      .optional(),
  }),
  binding: z
    .strictObject({
      system: resourceKey,
      entityType: resourceKey,
      idField: resourceKey,
      source:
        callback<
          (context: {
            principal: Principal;
            operationId: string;
            args: unknown;
          }) => ResourceSource | null
        >(),
    })
    .optional(),
  actions: z.record(resourceKey, action).optional(),
  proposalFields: keys.optional(),
});

export type ResourceSpec = z.infer<typeof schema>;
export type ResourceAction = z.infer<typeof action> & { key: string; dependsOn: string[] };

export function parseResource(owner: string, raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(
      "BAD_REQUEST",
      `${owner}: invalid resource at ${parsed.error.issues[0]?.path.join(".")}`,
    );
  const spec = parsed.data;
  const { fields, binding, queries, actions, titleField, proposalFields, views } = spec;
  const check = (ok: boolean, path: string) => {
    if (!ok) throw new AppError("BAD_REQUEST", `${owner} / ${spec.key}: invalid ${path}`);
  };
  const exists = (key: string) => Object.hasOwn(fields, key);
  check(
    Object.keys(fields).length <= 64 && exists(titleField) && fields[titleField]?.type === "text",
    "titleField or fields",
  );
  check(!!binding === !!queries.get, "binding / queries.get");
  check(
    [...(views?.table ?? []), ...(views?.detail ?? []), ...(proposalFields ?? [])].every(exists),
    "view or proposal field",
  );
  const entries = Object.entries(actions ?? {});
  check(entries.length <= 1 && (!entries.length || !!binding), "actions");
  const entry = entries[0];
  const act: ResourceAction | undefined = entry
    ? { ...entry[1], key: entry[0], dependsOn: entry[1].dependsOn ?? entry[1].inputs }
    : undefined;
  if (act) {
    check(
      act.dependsOn.every(exists) &&
        act.inputs.every(
          (key) =>
            act.dependsOn.includes(key) &&
            key !== binding?.idField &&
            !["person", "reference"].includes(fields[key]?.type ?? ""),
        ),
      "inputs / dependsOn",
    );
  }
  check(
    !proposalFields ||
      (proposalFields.every((key) => key !== binding?.idField) &&
        !!act?.inputs.every((key) => proposalFields.includes(key))),
    "proposalFields",
  );
  if (act) act.operation = Object.freeze({ ...act.operation });
  return { spec, action: act };
}

/** Labels and enum ordering do not change the meaning of a saved value. */
export function fieldRule(shape: ResourceSchema, key: string) {
  const entry = shape.fields[key];
  if (!entry) return null;
  const { label: _, ...field } = entry.field;
  if (field.type === "enum")
    return [
      entry.identity,
      "enum",
      field.nullable ?? false,
      field.options.map((o) => o.value).sort(),
    ];
  return [entry.identity, field];
}

export function describeResource(owner: string, spec: ResourceSpec, act?: ResourceAction) {
  const { key, label, titleField, fields, views, proposalFields } = spec;
  return structuredClone({
    owner,
    key,
    label,
    titleField,
    fields,
    views,
    proposalFields: proposalFields ?? [],
    action: act
      ? { key: act.key, label: act.label, inputs: act.inputs, dependsOn: act.dependsOn }
      : undefined,
  });
}

const link = z.strictObject({ id: z.string().min(1).max(128), label });
export function validValue(field: ResourceField, value: unknown): boolean {
  if (value === null) return field.nullable === true;
  switch (field.type) {
    case "text":
      return typeof value === "string" && value.length <= 4096;
    case "date":
      return (
        typeof value === "string" && date.safeParse(value).success && !value.startsWith("0000")
      );
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "enum":
      return field.options.some((o) => o.value === value);
    case "duration":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    case "reference":
    case "person":
      return (field.multiple ? z.array(link).max(50) : link).safeParse(value).success;
  }
}

/** References have already been validated by project. Only display names belong in a proposal. */
export function proposalValues(spec: ResourceSpec, values: Values, fields: string[]) {
  const visible = pick(values, fields);
  for (const [key, value] of Object.entries(visible)) {
    const type = spec.fields[key]?.type;
    if (value !== null && (type === "person" || type === "reference")) {
      const display = (linkValue: unknown) => (linkValue as { label: string }).label;
      visible[key] = Array.isArray(value) ? value.map(display) : display(value);
    }
  }
  return visible;
}

export function project(spec: ResourceSpec, raw: Values): Values {
  const values: Values = {};
  for (const [key, field] of Object.entries(spec.fields)) {
    if (Object.hasOwn(raw, key) && validValue(field, raw[key])) values[key] = raw[key];
  }
  return values;
}

export function validateInput(
  spec: ResourceSpec,
  act: ResourceAction,
  base: Values,
  input: Values,
) {
  if (
    Object.keys(input).length !== act.inputs.length ||
    !act.inputs.every((key) => {
      const field = spec.fields[key];
      return field && Object.hasOwn(input, key) && validValue(field, input[key]);
    })
  )
    throw new AppError("BAD_REQUEST", "Invalid resource action input");
  if (
    act.validate &&
    act.validate(structuredClone({ ...pick(base, act.dependsOn), ...input })) !== true
  )
    throw new AppError("BAD_REQUEST", "Invalid resource field combination");
}
