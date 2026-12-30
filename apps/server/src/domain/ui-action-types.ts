import type { UiActionStatus } from "../types/primitives.js";
import type { PersistentApprovalStore } from "./approvals.js";
import type { UserPrincipal } from "./auth.js";
import type { ChangeSetEngine } from "./changesets.js";
import type { ContextReceiptStore } from "./context-receipts.js";
import type { OperationRegistry } from "./operations.js";

export interface UiActionStateRecord {
  sessionId: string;
  actionId: string;
  actionType: string;
  cardId: string | null;
  operationId: string | null;
  changesetId: string | null;
  approvalId: string | null;
  entityUris: string[];
  expectedPreimageHash: string | null;
  status: UiActionStatus;
  result: unknown;
  updatedAt: string;
}

export interface UiActionHandlerDef<TParams = unknown> {
  actionType: string;
  paramsSchema: {
    safeParse(
      input: unknown,
    ): { success: true; data: TParams } | { success: false; error: { message: string } };
  };
  execute(input: {
    params: TParams;
    actor: UserPrincipal;
    sessionId: string;
    actionId: string;
  }): Promise<unknown>;
}

export interface ExecuteUiActionInput {
  sessionId: string;
  actionId: string;
  actionType: string;
  cardId?: string;
  operationId?: string;
  targetScope?: string;
  entityUris?: string[];
  expectedPreimageHash?: string;
  approvalId?: string;
  label?: string;
  params: unknown;
  actor: UserPrincipal;
}

export interface EntityInvalidationEvent {
  sessionId: string;
  entityUris: string[];
  newPreimageHash?: string;
  sourceActionId: string;
  reason: string;
}

export interface UiActionRegistryOptions {
  operations?: OperationRegistry;
  changesets?: ChangeSetEngine;
  approvals?: PersistentApprovalStore;
  receipts?: ContextReceiptStore;
  onStateChanged?: (record: UiActionStateRecord) => void;
  onEntitiesInvalidated?: (event: EntityInvalidationEvent) => void;
}

export interface UiActionRegistry {
  register<TParams>(def: UiActionHandlerDef<TParams>, options?: { ownerId?: string }): void;
  unregister(actionType: string): boolean;
  unregisterByOwner(ownerId: string): number;
  has(actionType: string): boolean;
  execute(input: ExecuteUiActionInput): Promise<UiActionStateRecord>;
  verifyUnknown(input: {
    sessionId: string;
    actionId: string;
    targetScope?: string;
    actor: UserPrincipal;
  }): Promise<UiActionStateRecord>;
  markApprovalDenied(approvalId: string, reason?: string): number;
  listStates(sessionId: string): UiActionStateRecord[];
  recoverOnStartup(): number;
}
