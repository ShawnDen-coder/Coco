import type {
  OperationCallContext as PluginContext,
  OperationDefinition as PluginOperation,
} from "@coco/plugin-sdk/runtime";

export type { OperationPreview, StepExecutionResult } from "@coco/plugin-sdk/runtime";

import type { OperationPreview, StepExecutionResult } from "@coco/plugin-sdk/runtime";
import { AppError } from "../errors.js";
import type { RiskLevel } from "../types/primitives.js";
import type { Principal } from "./auth.js";
import { computeCanonicalArgsHash, maxRiskLevel } from "./canonical.js";

export type OperationDefinition<TInput = unknown, TOutput = unknown> = PluginOperation<
  TInput,
  TOutput,
  Principal
>;
export type OperationCallContext = PluginContext<Principal>;

// Distinguish pre-dispatch schema errors from failures inside plugin code.
export class OperationInputError extends AppError {
  constructor(
    readonly operationId: string,
    message: string,
  ) {
    super("BAD_REQUEST", `Invalid input for operation "${operationId}": ${message}`);
  }
}

export interface OperationMetadata {
  operationId: string;
  description: string;
  system: string;
  declaredRiskLevel: RiskLevel;
  effectiveRiskLevel: RiskLevel;
  hasWrites: boolean;
  referencedOperationIds: string[];
  parameterSchema?: Record<string, unknown>;
}

// A provider's state hash alone cannot bind the chosen target, scope of impact or arguments.
export function sameWritePreview(previous: OperationPreview, current: OperationPreview) {
  const evidence = ({
    canonicalArgsHash,
    preimageHash,
    effectiveRiskLevel,
    targetUris,
    affectedRows,
    diffs,
  }: OperationPreview) =>
    computeCanonicalArgsHash([
      canonicalArgsHash,
      preimageHash,
      effectiveRiskLevel,
      targetUris,
      affectedRows,
      diffs,
    ]);
  return evidence(previous) === evidence(current);
}
export interface PreparedOperation {
  args: unknown;
  preview(): Promise<OperationPreview>;
  execute(): Promise<StepExecutionResult>;
}

export interface OperationRegistry {
  prepare(operationId: string, rawInput: unknown, ctx: OperationCallContext): PreparedOperation;
  getMetadata(operationId: string): OperationMetadata | undefined;
  ownerOf(operationId: string): string | undefined;
  register<TInput, TOutput>(
    def: OperationDefinition<TInput, TOutput>,
    options?: { ownerId?: string },
  ): void;
  unregister(operationId: string): boolean;
  unregisterByOwner(ownerId: string): number;
  get(operationId: string): OperationDefinition | undefined;
  list(): OperationMetadata[];
  computeEffectiveRiskLevel(operationId: string, visited?: Set<string>): RiskLevel;
  preview(
    operationId: string,
    rawInput: unknown,
    ctx: OperationCallContext,
  ): Promise<OperationPreview>;
  execute(
    operationId: string,
    rawInput: unknown,
    ctx: OperationCallContext,
  ): Promise<StepExecutionResult>;
}

/**
 * Unified Operation registry shared by Pi Agent tools, the Scheduler, and RPC/UI buttons.
 * Enforces monotonic risk escalation: a composite operation's effective risk is always
 * >= the maximum risk of every referenced operation and never downgraded below `draft_write`
 * when `hasWrites` is true.
 */
export function createOperationRegistry(): OperationRegistry {
  const defs = new Map<string, OperationDefinition>();
  const owners = new Map<string, string>();

  const computeEffectiveRiskLevel = (
    operationId: string,
    visited = new Set<string>(),
  ): RiskLevel => {
    const def = defs.get(operationId);
    if (!def) {
      // Unknown referenced operations fail closed as high-risk writes.
      return "prod_write";
    }
    if (visited.has(operationId)) {
      return def.declaredRiskLevel;
    }
    visited.add(operationId);
    const candidates: RiskLevel[] = [def.declaredRiskLevel];
    if (def.hasWrites) {
      candidates.push("draft_write");
    }
    for (const refId of def.referencedOperationIds ?? []) {
      candidates.push(computeEffectiveRiskLevel(refId, visited));
    }
    return maxRiskLevel(candidates);
  };

  const metadata = (def: OperationDefinition): OperationMetadata => ({
    operationId: def.operationId,
    description: def.description,
    system: def.system,
    declaredRiskLevel: def.declaredRiskLevel,
    effectiveRiskLevel: computeEffectiveRiskLevel(def.operationId),
    hasWrites: def.hasWrites,
    referencedOperationIds: [...(def.referencedOperationIds ?? [])],
    ...(def.parameterSchema ? { parameterSchema: def.parameterSchema } : {}),
  });

  const prepare: OperationRegistry["prepare"] = (operationId, rawInput, ctx) => {
    const def = defs.get(operationId);
    if (!def) throw new AppError("NOT_FOUND", `Operation not registered: ${operationId}`);
    const parsed = def.inputSchema.safeParse(rawInput);
    if (!parsed.success) throw new OperationInputError(operationId, parsed.error.message);
    const effectiveRiskLevel = computeEffectiveRiskLevel(operationId);
    const assertCurrent = () => {
      if (
        defs.get(operationId) !== def ||
        computeEffectiveRiskLevel(operationId) !== effectiveRiskLevel
      ) {
        throw new AppError("CONFLICT", "Operation changed since preview");
      }
    };
    return {
      args: parsed.data,
      preview: async () => {
        assertCurrent();
        const preview = await def.preview(parsed.data, ctx);
        assertCurrent();
        return {
          ...preview,
          // Providers may reuse arrays between reads. A later preview must never
          // mutate the target or diff already shown to an approver.
          targetUris: [...preview.targetUris],
          diffs: structuredClone(preview.diffs),
          effectiveRiskLevel,
          canonicalArgsHash: computeCanonicalArgsHash(parsed.data),
        };
      },
      execute: async () => {
        assertCurrent();
        return def.execute(parsed.data, ctx);
      },
    };
  };

  return {
    prepare,
    ownerOf: (id) => owners.get(id),
    getMetadata: (id) => {
      const def = defs.get(id);
      return def && metadata(def);
    },
    register: (def, options) => {
      if (!def.operationId.trim()) {
        throw new AppError("BAD_REQUEST", "operationId is required");
      }
      if (defs.has(def.operationId) && owners.get(def.operationId) !== options?.ownerId) {
        throw new AppError(
          "CONFLICT",
          `Operation "${def.operationId}" is already registered by another owner`,
        );
      }
      defs.set(def.operationId, def as OperationDefinition);
      if (options?.ownerId) {
        owners.set(def.operationId, options.ownerId);
      } else {
        owners.delete(def.operationId);
      }
    },

    unregister: (operationId) => {
      owners.delete(operationId);
      return defs.delete(operationId);
    },

    unregisterByOwner: (ownerId) => {
      let count = 0;
      for (const [operationId, owner] of owners.entries()) {
        if (owner === ownerId) {
          owners.delete(operationId);
          defs.delete(operationId);
          count += 1;
        }
      }
      return count;
    },

    get: (operationId) => defs.get(operationId),

    list: () => [...defs.values()].map(metadata),
    computeEffectiveRiskLevel,
    preview: async (...args) => prepare(...args).preview(),
    execute: async (...args) => prepare(...args).execute(),
  };
}
