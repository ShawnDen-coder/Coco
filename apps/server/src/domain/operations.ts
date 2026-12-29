import type { z } from "zod";
import type { RiskLevel } from "../connectors/types.js";
import { AppError } from "../errors.js";
import type { Principal } from "./auth.js";
import { computeCanonicalArgsHash, maxRiskLevel } from "./canonical.js";
import type { CanonicalUri } from "./entity.js";

export interface DiffEntry {
  targetUri: CanonicalUri;
  field: string;
  before: unknown;
  after: unknown;
}

export interface OperationPreview {
  targetUris: CanonicalUri[];
  preimageHash: string;
  diffs: DiffEntry[];
  affectedRows: number;
  effectiveRiskLevel: RiskLevel;
  canonicalArgsHash: string;
}

export interface StepExecutionResult<TData = unknown> {
  outcome: "confirmed" | "rejected" | "unknown";
  data?: TData;
  details?: Record<string, unknown>;
  recoveryHint?: string;
  errorMessage?: string;
}

export interface OperationCallContext {
  principal: Principal;
  scope: string;
  signal?: AbortSignal;
}

export interface OperationDefinition<TInput = unknown, TOutput = unknown> {
  operationId: string;
  description: string;
  system: string;
  declaredRiskLevel: RiskLevel;
  hasWrites: boolean;
  referencedOperationIds?: string[];
  inputSchema: z.ZodType<TInput>;
  preview(
    input: TInput,
    ctx: OperationCallContext,
  ): Promise<Omit<OperationPreview, "effectiveRiskLevel" | "canonicalArgsHash">>;
  execute(input: TInput, ctx: OperationCallContext): Promise<StepExecutionResult<TOutput>>;
  verify?(
    targetUri: CanonicalUri,
    ctx: OperationCallContext,
  ): Promise<"confirmed" | "rejected" | "unknown">;
}

export interface OperationMetadata {
  operationId: string;
  description: string;
  system: string;
  declaredRiskLevel: RiskLevel;
  effectiveRiskLevel: RiskLevel;
  hasWrites: boolean;
  referencedOperationIds: string[];
}

export interface OperationRegistry {
  register<TInput, TOutput>(def: OperationDefinition<TInput, TOutput>): void;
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

  return {
    register: (def) => {
      if (!def.operationId.trim()) {
        throw new AppError("BAD_REQUEST", "operationId is required");
      }
      defs.set(def.operationId, def as OperationDefinition);
    },

    get: (operationId) => defs.get(operationId),

    list: () =>
      [...defs.values()].map((def) => ({
        operationId: def.operationId,
        description: def.description,
        system: def.system,
        declaredRiskLevel: def.declaredRiskLevel,
        effectiveRiskLevel: computeEffectiveRiskLevel(def.operationId),
        hasWrites: def.hasWrites,
        referencedOperationIds: [...(def.referencedOperationIds ?? [])],
      })),

    computeEffectiveRiskLevel,

    preview: async (operationId, rawInput, ctx) => {
      const def = defs.get(operationId);
      if (!def) {
        throw new AppError("NOT_FOUND", `Operation not registered: ${operationId}`);
      }
      const parsed = def.inputSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new AppError(
          "BAD_REQUEST",
          `Invalid input for operation "${operationId}": ${parsed.error.message}`,
        );
      }
      const preview = await def.preview(parsed.data, ctx);
      return {
        ...preview,
        effectiveRiskLevel: computeEffectiveRiskLevel(operationId),
        canonicalArgsHash: computeCanonicalArgsHash(parsed.data),
      };
    },

    execute: async (operationId, rawInput, ctx) => {
      const def = defs.get(operationId);
      if (!def) {
        throw new AppError("NOT_FOUND", `Operation not registered: ${operationId}`);
      }
      const parsed = def.inputSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new AppError(
          "BAD_REQUEST",
          `Invalid input for operation "${operationId}": ${parsed.error.message}`,
        );
      }
      return def.execute(parsed.data, ctx);
    },
  };
}
