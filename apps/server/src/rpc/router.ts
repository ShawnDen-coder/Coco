import { eventIterator, ORPCError, os, type RouterClient } from "@orpc/server";
import { z } from "zod";
import type { CocoBridge } from "../bridge.js";
import {
  DEFAULT_MAX_GRANT_TTL_MS,
  DEFAULT_MAX_NOTE_LENGTH,
  MAX_LIST_LIMIT,
  MAX_RUN_LIST_LIMIT,
} from "../constants.js";
import type { PersistentApprovalStore, StandingGrantStore } from "../domain/approvals.js";
import type { AuditLogger } from "../domain/audit.js";
import type { AuthPort, UserPrincipal } from "../domain/auth.js";
import type { ChangeSetEngine } from "../domain/changesets.js";
import type { ConnectorRegistry } from "../domain/connector-registry.js";
import type { DataSnapshotStore } from "../domain/data-snapshots.js";
import type { DatasetStore } from "../domain/datasets.js";
import type { ExtensionRegistry } from "../domain/extensions.js";
import type { FindingStore } from "../domain/findings.js";
import type { Scheduler } from "../domain/scheduler.js";
import type { UiActionRegistry } from "../domain/ui-actions.js";
import { AppError } from "../errors.js";
import type { ProviderController } from "../providers.js";
import {
  ApprovalDecisionSchema,
  FindingSeveritySchema,
  FindingStatusSchema,
  PersistentApprovalStatusSchema,
} from "../types/primitives.js";
import {
  ActionInputSchema,
  ArchiveSessionInputSchema,
  CocoEventSchema,
  CreateSessionInputSchema,
  DispatchQueuedInputSchema,
  PinSessionInputSchema,
  RenameSessionInputSchema,
  SelectModelInputSchema,
  SendInputSchema,
  SetApiKeyInputSchema,
  WithdrawQueuedInputSchema,
} from "./types.js";

export interface RpcContext {
  principal: UserPrincipal | null;
  authPort: AuthPort;
  accessToken: string | null;
  audit?: AuditLogger;
  connectors?: ConnectorRegistry;
  datasets?: DatasetStore;
  scheduler?: Scheduler;
  approvals?: PersistentApprovalStore;
  grants?: StandingGrantStore;
  changesets?: ChangeSetEngine;
  findings?: FindingStore;
  extensions?: ExtensionRegistry;
  dataSnapshots?: DataSnapshotStore;
  uiActions?: UiActionRegistry;
  bridge: CocoBridge;
  providers: ProviderController;
  setAuthCookie: (token: string) => void;
  clearAuthCookie: () => void;
}

const APP_ERROR_TO_ORPC = {
  BAD_REQUEST: "BAD_REQUEST",
  UNAUTHORIZED: "UNAUTHORIZED",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  INTERNAL: "INTERNAL_SERVER_ERROR",
} as const;

const base = os.$context<RpcContext>().use(async ({ next }) => {
  try {
    return await next();
  } catch (err) {
    if (err instanceof ORPCError) throw err;
    if (err instanceof AppError) {
      throw new ORPCError(APP_ERROR_TO_ORPC[err.code], { message: err.message });
    }
    throw err;
  }
});

const authed = base.use(({ context, next }) => {
  if (!context.principal) {
    throw new ORPCError("UNAUTHORIZED", { message: "Authentication required" });
  }
  return next({ context: { ...context, principal: context.principal } });
});

function requireDep<T>(dep: T | undefined, label: string): T {
  if (!dep) {
    throw new AppError("NOT_FOUND", `${label} unavailable`);
  }
  return dep;
}

export const appRouter = {
  auth: {
    status: base.handler(({ context }) => ({
      authenticated: Boolean(context.principal),
      authRequired: context.authPort.authRequired,
      authMode: context.authPort.mode,
      principal: context.principal
        ? {
            actorId: context.principal.actorId,
            displayName: context.principal.displayName,
            roles: context.principal.roles,
            authMode: context.principal.authMode,
          }
        : null,
    })),
    login: base.input(z.object({ token: z.string().min(1) })).handler(({ input, context }) => {
      if (context.authPort.mode === "team") {
        throw new AppError("BAD_REQUEST", "Token login is disabled in team SSO mode");
      }
      if (!context.authPort.authRequired) {
        return { authenticated: true };
      }
      const verified = context.authPort.verifyLoginToken(input.token);
      if (!verified) {
        context.audit?.record({
          actorId: "anonymous",
          action: "auth.login",
          outcome: "denied",
          detail: { reason: "invalid_token" },
        });
        throw new AppError("UNAUTHORIZED", "Invalid access token");
      }
      context.setAuthCookie(input.token);
      context.audit?.record({
        actorId: verified.actorId,
        action: "auth.login",
        outcome: "ok",
      });
      return { authenticated: true };
    }),
    logout: base.handler(({ context }) => {
      context.clearAuthCookie();
      if (context.principal) {
        context.audit?.record({
          actorId: context.principal.actorId,
          action: "auth.logout",
          outcome: "ok",
        });
      }
      return { authenticated: !context.authPort.authRequired };
    }),
  },

  session: {
    list: authed.handler(({ context }) => context.bridge.listSessions()),
    create: authed
      .input(CreateSessionInputSchema.optional())
      .handler(async ({ input, context }) => {
        const res = await context.bridge.createSession(input, context.principal);
        context.audit?.record({
          actorId: context.principal.actorId,
          action: "session.create",
          targetUri: `coco:session:${res.sessionId}`,
          outcome: "ok",
        });
        return res;
      }),
    select: authed
      .input(z.object({ sessionId: z.string().min(1) }))
      .handler(({ input, context }) => context.bridge.selectSession(input.sessionId)),
    rename: authed
      .input(RenameSessionInputSchema)
      .handler(({ input, context }) => context.bridge.renameSession(input.sessionId, input.title)),
    archive: authed
      .input(ArchiveSessionInputSchema)
      .handler(({ input, context }) =>
        context.bridge.archiveSession(input.sessionId, input.archived),
      ),
    pin: authed
      .input(PinSessionInputSchema)
      .handler(({ input, context }) => context.bridge.pinSession(input.sessionId, input.pinned)),
    delete: authed
      .input(z.object({ sessionId: z.string().min(1) }))
      .handler(async ({ input, context }) => {
        const res = await context.bridge.deleteSession(input.sessionId);
        context.audit?.record({
          actorId: context.principal.actorId,
          action: "session.delete",
          targetUri: `coco:session:${input.sessionId}`,
          outcome: "ok",
        });
        return res;
      }),
    markRead: authed
      .input(z.object({ sessionId: z.string().min(1) }))
      .handler(({ input, context }) => context.bridge.markSessionRead(input.sessionId)),
  },

  chat: {
    getSnapshot: authed
      .input(z.object({ sessionId: z.string().min(1).optional() }).optional())
      .handler(({ input, context }) => context.bridge.getSnapshot(input?.sessionId)),
    send: authed.input(SendInputSchema).handler(({ input, context }) => context.bridge.send(input)),
    withdrawQueued: authed
      .input(WithdrawQueuedInputSchema)
      .handler(({ input, context }) =>
        context.bridge.withdrawQueued(input.sessionId, input.itemId),
      ),
    dispatchQueued: authed
      .input(DispatchQueuedInputSchema)
      .handler(({ input, context }) =>
        context.bridge.dispatchQueued(
          input.sessionId,
          input.itemId,
          input.mode,
          input.capabilities,
        ),
      ),
    stop: authed
      .input(z.object({ sessionId: z.string().min(1).optional() }).optional())
      .handler(async ({ input, context }) => {
        await context.bridge.stop(input?.sessionId);
        return { ok: true };
      }),
    reset: authed.handler(async ({ context }) => {
      const res = await context.bridge.reset(context.principal);
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "chat.reset",
        targetUri: `coco:session:${res.sessionId}`,
        outcome: "ok",
      });
      return res;
    }),
    subscribe: authed
      .input(
        z.object({
          afterSeq: z.number().int().nonnegative().optional(),
          focusSessionId: z.string().min(1).optional(),
        }),
      )
      .output(eventIterator(CocoEventSchema))
      .handler(async function* ({ input, context, signal }) {
        yield* context.bridge.subscribe(input.afterSeq, signal, input.focusSessionId);
      }),
  },

  action: {
    submit: authed.input(ActionInputSchema).handler(async ({ input, context }) => {
      const res = await context.bridge.submitAction(input, context.principal);
      if (input.kind === "approval") {
        context.audit?.record({
          actorId: context.principal.actorId,
          action: "approval.resolve",
          targetUri: input.sessionId ? `coco:session:${input.sessionId}` : undefined,
          outcome: res.ok ? "ok" : "denied",
          detail: { approvalId: input.id, decision: input.payload.decision },
        });
      }
      return res;
    }),
    runUi: authed
      .input(
        z.object({
          sessionId: z.string().min(1),
          actionId: z.string().min(1),
          actionType: z.string().min(1),
          params: z.record(z.string(), z.unknown()).optional(),
        }),
      )
      .handler(({ input, context }) =>
        requireDep(context.uiActions, "UI action registry").execute({
          sessionId: input.sessionId,
          actionId: input.actionId,
          actionType: input.actionType,
          params: input.params ?? {},
          actor: context.principal,
        }),
      ),
    listUiStates: authed
      .input(z.object({ sessionId: z.string().min(1) }))
      .handler(({ input, context }) => context.uiActions?.listStates(input.sessionId) ?? []),
  },

  model: {
    list: authed.handler(({ context }) => context.bridge.listModels()),
    select: authed.input(SelectModelInputSchema).handler(async ({ input, context }) => {
      const res = await context.bridge.selectModel(input);
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "model.select",
        targetUri: input.sessionId ? `coco:session:${input.sessionId}` : undefined,
        outcome: "ok",
        detail: { provider: res.provider, modelId: res.modelId },
      });
      return res;
    }),
  },

  provider: {
    list: authed.handler(({ context }) => context.providers.list()),
    setApiKey: authed.input(SetApiKeyInputSchema).handler(async ({ input, context }) => {
      const res = await context.providers.setApiKey(input.providerId, input.apiKey);
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "provider.setApiKey",
        targetUri: `coco:provider:${input.providerId}`,
        outcome: "ok",
      });
      return res;
    }),
    logout: authed
      .input(z.object({ providerId: z.literal("deepseek") }))
      .handler(async ({ input, context }) => {
        const res = await context.providers.logout(input.providerId);
        context.audit?.record({
          actorId: context.principal.actorId,
          action: "provider.logout",
          targetUri: `coco:provider:${input.providerId}`,
          outcome: "ok",
        });
        return res;
      }),
  },

  connector: {
    listHealth: authed.handler(({ context }) => context.connectors?.listHealth() ?? []),
  },

  dataset: {
    list: authed.handler(({ context }) => context.datasets?.listDatasets() ?? []),
    getRows: authed
      .input(
        z.object({
          datasetId: z.string().min(1),
          offset: z.number().int().nonnegative().optional(),
          limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
        }),
      )
      .handler(({ input, context }) =>
        requireDep(context.datasets, "Dataset store").readActiveRows(input.datasetId, {
          offset: input.offset,
          limit: input.limit,
        }),
      ),
  },

  scheduler: {
    listJobs: authed.handler(({ context }) => context.scheduler?.listJobs() ?? []),
    listRuns: authed
      .input(
        z
          .object({
            jobId: z.string().min(1).optional(),
            limit: z.number().int().positive().max(MAX_RUN_LIST_LIMIT).optional(),
          })
          .optional(),
      )
      .handler(
        ({ input, context }) => context.scheduler?.listRuns(input?.jobId, input?.limit) ?? [],
      ),
    triggerManual: authed
      .input(z.object({ jobId: z.string().min(1) }))
      .handler(({ input, context }) =>
        requireDep(context.scheduler, "Scheduler").triggerManual(
          input.jobId,
          context.principal.actorId,
        ),
      ),
    setEnabled: authed
      .input(z.object({ jobId: z.string().min(1), enabled: z.boolean() }))
      .handler(({ input, context }) => {
        const job = requireDep(context.scheduler, "Scheduler").setEnabled(
          input.jobId,
          input.enabled,
        );
        context.audit?.record({
          actorId: context.principal.actorId,
          ownerActorId: job.ownerActorId,
          action: "scheduler.setEnabled",
          targetUri: `coco:job:${job.jobId}`,
          outcome: "ok",
          detail: { enabled: input.enabled },
        });
        return job;
      }),
  },

  approval: {
    list: authed
      .input(
        z
          .object({
            status: PersistentApprovalStatusSchema.optional(),
            targetScope: z.string().min(1).optional(),
            limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
          })
          .optional(),
      )
      .handler(({ input, context }) => context.approvals?.list(input) ?? []),
    resolve: authed
      .input(
        z.object({
          approvalId: z.string().min(1),
          targetScope: z.string().min(1),
          decision: ApprovalDecisionSchema,
          expectedCanonicalArgsHash: z.string().min(1).optional(),
          reason: z.string().max(DEFAULT_MAX_NOTE_LENGTH).optional(),
        }),
      )
      .handler(({ input, context }) =>
        requireDep(context.approvals, "Persistent approval store").resolve({
          ...input,
          actor: context.principal,
        }),
      ),
  },

  grant: {
    list: authed.handler(({ context }) => context.grants?.list() ?? []),
    create: authed
      .input(
        z.object({
          allowedOperationIds: z.array(z.string().min(1)).min(1),
          allowedScopes: z.array(z.string().min(1)).min(1),
          maxRiskLevel: z.enum(["read", "draft_write"]),
          maxAffectedRows: z.number().int().nonnegative(),
          ttlMs: z.number().int().positive().max(DEFAULT_MAX_GRANT_TTL_MS),
        }),
      )
      .handler(({ input, context }) =>
        requireDep(context.grants, "Standing grant store").create({
          ownerActorId: context.principal.actorId,
          ...input,
        }),
      ),
    revoke: authed
      .input(z.object({ grantId: z.string().min(1) }))
      .handler(({ input, context }) => ({
        ok: requireDep(context.grants, "Standing grant store").revoke(
          input.grantId,
          context.principal.actorId,
        ),
      })),
  },

  changeset: {
    list: authed
      .input(
        z
          .object({ limit: z.number().int().positive().max(MAX_RUN_LIST_LIMIT).optional() })
          .optional(),
      )
      .handler(({ input, context }) => context.changesets?.list(input?.limit) ?? []),
    settleUnknown: authed
      .input(
        z.object({
          changesetId: z.string().min(1),
          stepId: z.string().min(1),
          resolution: z.enum(["confirmed", "rejected"]),
          note: z.string().max(DEFAULT_MAX_NOTE_LENGTH).optional(),
        }),
      )
      .handler(({ input, context }) =>
        requireDep(context.changesets, "ChangeSet engine").settleUnknownStep({
          ...input,
          actorId: context.principal.actorId,
        }),
      ),
  },

  finding: {
    list: authed
      .input(
        z
          .object({
            status: FindingStatusSchema.optional(),
            severity: FindingSeveritySchema.optional(),
            entityUri: z.string().min(1).optional(),
            extensionId: z.string().min(1).optional(),
            limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
          })
          .optional(),
      )
      .handler(({ input, context }) => context.findings?.list(input) ?? []),
    transitionStatus: authed
      .input(
        z.object({
          findingId: z.string().min(1),
          status: FindingStatusSchema,
        }),
      )
      .handler(({ input, context }) =>
        requireDep(context.findings, "Finding store").transitionStatus({
          findingId: input.findingId,
          status: input.status,
          actorId: context.principal.actorId,
        }),
      ),
  },

  extension: {
    listRevisions: authed
      .input(z.object({ extensionId: z.string().min(1).optional() }).optional())
      .handler(({ input, context }) => context.extensions?.listRevisions(input?.extensionId) ?? []),
    saveDraft: authed
      .input(z.object({ manifest: z.record(z.string(), z.unknown()) }))
      .handler(({ input, context }) =>
        requireDep(context.extensions, "Extension registry").saveDraft(
          input.manifest,
          context.principal.actorId,
        ),
      ),
    validate: authed
      .input(z.object({ extensionId: z.string().min(1), version: z.number().int().positive() }))
      .handler(({ input, context }) =>
        requireDep(context.extensions, "Extension registry").validateDraft(
          input.extensionId,
          input.version,
        ),
      ),
    activate: authed
      .input(z.object({ extensionId: z.string().min(1), version: z.number().int().positive() }))
      .handler(({ input, context }) =>
        requireDep(context.extensions, "Extension registry").activate(
          input.extensionId,
          input.version,
          context.principal.actorId,
        ),
      ),
    rollback: authed
      .input(
        z.object({ extensionId: z.string().min(1), targetVersion: z.number().int().positive() }),
      )
      .handler(({ input, context }) =>
        requireDep(context.extensions, "Extension registry").rollback(
          input.extensionId,
          input.targetVersion,
          context.principal.actorId,
        ),
      ),
    disable: authed
      .input(z.object({ extensionId: z.string().min(1) }))
      .handler(({ input, context }) => ({
        ok: requireDep(context.extensions, "Extension registry").disable(
          input.extensionId,
          context.principal.actorId,
        ),
      })),
  },

  dataRef: {
    getPage: authed
      .input(
        z.object({
          dataRef: z.string().min(1),
          offset: z.number().int().nonnegative().optional(),
          limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
        }),
      )
      .handler(({ input, context }) =>
        requireDep(context.dataSnapshots, "Data snapshot store").readPage(input.dataRef, {
          offset: input.offset,
          limit: input.limit,
        }),
      ),
  },
};

export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
export type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ApprovalRecord,
  ArchiveSessionInput,
  AttachmentRef,
  ChangeSetDto,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  ConnectorHealthDto,
  CreateSessionInput,
  DataSnapshotPageDto,
  DatasetRowsPageDto,
  DatasetSummaryDto,
  DispatchQueuedInput,
  ExtensionRevisionDto,
  FindingDto,
  JobRunSummaryDto,
  JobSummaryDto,
  ModelInfo,
  PersistentApprovalDto,
  PinSessionInput,
  PrincipalSummary,
  ProviderInfo,
  QueuedMessage,
  RenameSessionInput,
  SelectModelInput,
  SendDispatch,
  SendInput,
  SendResult,
  SessionStatus,
  SessionSummary,
  SetApiKeyInput,
  StandingGrantDto,
  ThinkingLevel,
  ToolCallView,
  TurnFailure,
  TurnFailureReason,
  UiActionMeta,
  UiActionPayload,
  UiActionStateDto,
  WithdrawQueuedInput,
  WithdrawQueuedOutcome,
  WithdrawQueuedResult,
} from "./types.js";
