import { desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { AppError, toErrorMessage } from "../errors.js";
import type { UiActionStatus } from "../types/primitives.js";
import { nowIso } from "../utils.js";
import type { UserPrincipal } from "./auth.js";
import type { DomainDb } from "./storage/db.js";
import { uiActionStates } from "./storage/schema.js";

export interface UiActionStateRecord {
  sessionId: string;
  actionId: string;
  actionType: string;
  status: UiActionStatus;
  result: unknown;
  updatedAt: string;
}

export interface UiActionHandlerDef<TParams = unknown> {
  actionType: string;
  paramsSchema: z.ZodType<TParams>;
  execute(input: {
    params: TParams;
    actor: UserPrincipal;
    sessionId: string;
    actionId: string;
  }): Promise<unknown>;
}

export interface UiActionRegistry {
  register<TParams>(def: UiActionHandlerDef<TParams>): void;
  has(actionType: string): boolean;
  execute(input: {
    sessionId: string;
    actionId: string;
    actionType: string;
    params: unknown;
    actor: UserPrincipal;
  }): Promise<UiActionStateRecord>;
  listStates(sessionId: string): UiActionStateRecord[];
}

type UiActionStateRow = typeof uiActionStates.$inferSelect;

function rowToState(row: UiActionStateRow): UiActionStateRecord {
  return {
    sessionId: row.sessionId,
    actionId: row.actionId,
    actionType: row.actionType,
    status: row.status,
    result: row.resultJson ? JSON.parse(row.resultJson) : null,
    updatedAt: row.updatedAt,
  };
}

/**
 * Zod-validated allowlist registry for deterministic `ui_action` RPC calls with
 * persistent in-place status tracking (`pending -> applied / failed`).
 */
export function createUiActionRegistry(domainDb: DomainDb): UiActionRegistry {
  const handlers = new Map<string, UiActionHandlerDef>();

  const upsertState = (
    sessionId: string,
    actionId: string,
    actionType: string,
    status: UiActionStatus,
    result: unknown,
  ): UiActionStateRecord => {
    const updatedAt = nowIso();
    const resultJson = result !== undefined ? JSON.stringify(result) : null;
    domainDb.orm
      .insert(uiActionStates)
      .values({ sessionId, actionId, actionType, status, resultJson, updatedAt })
      .onConflictDoUpdate({
        target: [uiActionStates.sessionId, uiActionStates.actionId],
        set: { actionType, status, resultJson, updatedAt },
      })
      .run();
    return { sessionId, actionId, actionType, status, result: result ?? null, updatedAt };
  };

  return {
    register: (def) => {
      handlers.set(def.actionType, def as UiActionHandlerDef);
    },

    has: (actionType) => handlers.has(actionType),

    execute: async ({ sessionId, actionId, actionType, params, actor }) => {
      const def = handlers.get(actionType);
      if (!def) {
        throw new AppError("BAD_REQUEST", `UI action "${actionType}" is not allowlisted`);
      }
      const parsed = def.paramsSchema.safeParse(params ?? {});
      if (!parsed.success) {
        throw new AppError(
          "BAD_REQUEST",
          `Invalid params for ui_action "${actionType}": ${parsed.error.message}`,
        );
      }

      upsertState(sessionId, actionId, actionType, "pending", null);
      try {
        const result = await def.execute({ params: parsed.data, actor, sessionId, actionId });
        return upsertState(sessionId, actionId, actionType, "applied", result);
      } catch (err) {
        return upsertState(sessionId, actionId, actionType, "failed", {
          error: toErrorMessage(err, String(err)),
        });
      }
    },

    listStates: (sessionId) => {
      const rows = domainDb.orm
        .select()
        .from(uiActionStates)
        .where(eq(uiActionStates.sessionId, sessionId))
        .orderBy(desc(uiActionStates.updatedAt))
        .all();
      return rows.map(rowToState);
    },
  };
}
