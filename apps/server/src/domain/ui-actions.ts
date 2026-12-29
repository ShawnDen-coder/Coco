import type { z } from "zod";
import { AppError } from "../errors.js";
import type { UserPrincipal } from "./auth.js";
import type { DomainDb } from "./storage/db.js";

export type UiActionStatus = "pending" | "applied" | "failed";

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

interface UiActionStateRow {
  session_id: string;
  action_id: string;
  action_type: string;
  status: UiActionStatus;
  result_json: string | null;
  updated_at: string;
}

function rowToState(row: UiActionStateRow): UiActionStateRecord {
  return {
    sessionId: row.session_id,
    actionId: row.action_id,
    actionType: row.action_type,
    status: row.status,
    result: row.result_json ? JSON.parse(row.result_json) : null,
    updatedAt: row.updated_at,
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
    const updatedAt = new Date().toISOString();
    domainDb.db
      .prepare(
        `INSERT INTO ui_action_states (session_id, action_id, action_type, status, result_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, action_id) DO UPDATE SET
           status = excluded.status,
           result_json = excluded.result_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        sessionId,
        actionId,
        actionType,
        status,
        result !== undefined ? JSON.stringify(result) : null,
        updatedAt,
      );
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
        const message = err instanceof Error ? err.message : String(err);
        return upsertState(sessionId, actionId, actionType, "failed", { error: message });
      }
    },

    listStates: (sessionId) => {
      const rows = domainDb.db
        .prepare("SELECT * FROM ui_action_states WHERE session_id = ? ORDER BY updated_at DESC")
        .all(sessionId) as unknown as UiActionStateRow[];
      return rows.map(rowToState);
    },
  };
}
