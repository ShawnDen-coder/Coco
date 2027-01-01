import type { ResourceRead, ResourceSource } from "@coco/plugin-sdk/runtime";
import { z } from "zod";
import { AppError } from "../errors.js";
import type { Principal } from "./auth.js";
import { createOperationRegistry, type OperationDefinition } from "./operations.js";
import { action, callback, field, label, resourceKey } from "./resource-contract.js";

export const entityInfo = z.strictObject({ key: resourceKey, label, identity: label });
export const resourceSchema = z
  .strictObject({
    entity: entityInfo,
    titleField: resourceKey,
    fields: z
      .record(
        resourceKey,
        z.strictObject({
          identity: label,
          field,
          writable: z.boolean().optional(),
          shareable: z.boolean().optional(),
        }),
      )
      .refine((f) => Object.keys(f).length <= 4096),
  })
  .refine((s) => s.fields[s.titleField]?.field.type === "text");
export type Shape = z.infer<typeof resourceSchema>;
export const recordSchema = z.strictObject({
  type: resourceKey,
  scope: z.string(),
  id: z.string().min(1).max(128),
  values: z.record(z.string(), z.unknown()),
});
const definition = z.strictObject({
  version: z.literal(1),
  key: resourceKey,
  system: resourceKey,
  source: callback<(actor: Principal) => ResourceSource | null>(),
  read: z.custom<OperationDefinition>((v) => {
    const op = v as OperationDefinition;
    return (
      !!op &&
      typeof op.operationId === "string" &&
      !!op.operationId.trim() &&
      op.operationId.length <= 160 &&
      typeof op.system === "string" &&
      typeof op.description === "string" &&
      op.hasWrites === false &&
      op.declaredRiskLevel === "read" &&
      !op.referencedOperationIds?.length &&
      typeof op.inputSchema?.safeParse === "function" &&
      typeof op.execute === "function" &&
      typeof op.preview === "function"
    );
  }),
  modelFields: z.record(resourceKey, z.array(resourceKey).min(1).max(64)).optional(),
  action: action
    .extend({
      accepts: callback<(schema: Shape) => boolean>(),
      key: resourceKey,
      entity: resourceKey,
      proposalFields: z.array(resourceKey).min(1).max(64).optional(),
    })
    .optional(),
});
const scope = z.strictObject({
  scope: z.string().min(1).max(128),
  connectionRef: z.string().min(1).max(256),
  connectionRevision: z.int().nonnegative(),
});
export function unavailableSchema() {
  return new AppError("CONFLICT", "SCHEMA_UNAVAILABLE");
}
export function changedSchema() {
  return new AppError("CONFLICT", "SCHEMA_CHANGED");
}
export class ResourceProvider {
  readonly def;
  readonly operations = createOperationRegistry();
  constructor(
    readonly owner: string,
    raw: unknown,
  ) {
    const parsed = definition.safeParse(raw);
    if (!parsed.success)
      throw new AppError(
        "BAD_REQUEST",
        `${owner}: invalid provider at ${parsed.error.issues[0]?.path.join(".")}`,
      );
    const def = parsed.data;
    this.def = def;
    const a = def.action;
    if (a) {
      const depends = a.dependsOn ?? a.inputs;
      if (
        !a.inputs.every((k) => depends.includes(k)) ||
        (a.proposalFields &&
          (!a.inputs.every((k) => a.proposalFields?.includes(k)) ||
            !a.proposalFields.every((k) => def.modelFields?.[a.entity]?.includes(k))))
      )
        throw new AppError("BAD_REQUEST", "Invalid provider action dependencies or projection");
    }
    for (const op of [def.read, a?.operation])
      if (op) {
        if (this.operations.get(op.operationId))
          throw new AppError("CONFLICT", "Duplicate provider operation");
        this.operations.register(Object.freeze({ ...op }), { ownerId: owner });
      }
  }
  source(actor: Principal) {
    const s = scope.safeParse(this.def.source(actor));
    return s.success ? s.data : undefined;
  }
  async read(principal: Principal, input: ResourceRead) {
    const id = this.def.read.operationId;
    if (this.operations.computeEffectiveRiskLevel(id) !== "read") throw unavailableSchema();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await Promise.race([
        this.operations.execute(id, structuredClone(input), {
          principal,
          scope: input.source.scope,
          signal: controller.signal,
        }),
        new Promise<never>((_, reject) =>
          controller.signal.addEventListener("abort", () => reject(unavailableSchema()), {
            once: true,
          }),
        ),
      ]);
      if (res.outcome !== "confirmed") throw unavailableSchema();
      return res.data;
    } catch {
      throw unavailableSchema();
    } finally {
      clearTimeout(timer);
    }
  }
}
