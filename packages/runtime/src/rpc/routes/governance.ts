import { isPluginViewId } from "@coco/app-protocol";
import { z } from "zod";
import {
  DEFAULT_MAX_GRANT_TTL_MS,
  DEFAULT_MAX_NOTE_LENGTH,
  MAX_LIST_LIMIT,
  MAX_RUN_LIST_LIMIT,
} from "../../constants.js";
import { hasRole } from "../../domain/auth.js";
import { computeCanonicalArgsHash } from "../../domain/canonical.js";
import type { ChangeSetEngine } from "../../domain/changesets.js";
import {
  SaveUserHookRuleInputSchema,
  UserMcpServerEntrySchema,
} from "../../domain/mcp-config-store.js";
import { DEFAULT_MCP_APPROVAL_POLICY, McpApprovalPolicySchema } from "../../domain/mcp-policy.js";
import { operationPolicy } from "../../domain/operation-policy.js";
import { executeGuardedOperation } from "../../domain/operation-tools.js";
import { AppError } from "../../errors.js";
import {
  ApprovalDecisionSchema,
  FindingSeveritySchema,
  FindingStatusSchema,
  PersistentApprovalStatusSchema,
} from "../../types/primitives.js";
import { admin, approver, base, operator, requireDep } from "./shared.js";

export const approvalRouter = {
  list: base
    .input(
      z
        .object({
          status: PersistentApprovalStatusSchema.optional(),
          targetScope: z.string().min(1).optional(),
          limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
        })
        .optional(),
    )
    .handler(
      ({ input, context }) =>
        context.approvals
          ?.list(input)
          .filter(
            (record) =>
              !record.sessionId ||
              context.bridge.canReadSession(record.sessionId, context.principal),
          ) ?? [],
    ),
  resolve: base
    .input(
      z.object({
        approvalId: z.string().min(1),
        targetScope: z.string().min(1),
        decision: ApprovalDecisionSchema,
        expectedCanonicalArgsHash: z.string().min(1).optional(),
        reason: z.string().max(DEFAULT_MAX_NOTE_LENGTH).optional(),
      }),
    )
    .handler(({ input, context }) => {
      const store = requireDep(context.approvals, "Persistent approval store");
      const record = store.get(input.approvalId);
      if (record?.sessionId)
        context.bridge.assertSessionAccess(record.sessionId, context.principal);
      const resolved = store.resolve({
        ...input,
        actor: context.principal,
      });
      if (resolved.status === "denied") {
        context.uiActions?.markApprovalDenied?.(resolved.approvalId, input.reason);
      }
      context.bridge.notifyPersistentApprovalSettled(
        resolved.approvalId,
        resolved.status === "approved",
      );
      return resolved;
    }),
};

export const auditRouter = {
  list: base
    .input(
      z
        .object({
          cliName: z.string().trim().min(1).max(120).optional(),
          sessionId: z.string().trim().min(1).max(128).optional(),
          outcome: z.enum(["ok", "denied", "error", "unknown"]).optional(),
          search: z.string().trim().max(120).optional(),
          limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
        })
        .optional(),
    )
    .handler(({ input, context }) => context.audit?.listFiltered(input) ?? []),
};

export const grantRouter = {
  list: base.handler(({ context }) => context.grants?.list() ?? []),
  create: operator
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
  revoke: operator
    .input(z.object({ grantId: z.string().min(1) }))
    .handler(({ input, context }) => ({
      ok: requireDep(context.grants, "Standing grant store").revoke(
        input.grantId,
        context.principal.actorId,
        context.principal,
      ),
    })),
};

export const changesetRouter = {
  list: base
    .input(
      z
        .object({ limit: z.number().int().positive().max(MAX_RUN_LIST_LIMIT).optional() })
        .optional(),
    )
    .handler(({ input, context }) => context.changesets?.list(input?.limit) ?? []),
  settleUnknown: approver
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
        actor: context.principal,
      }),
    ),
};

export const findingRouter = {
  list: base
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
  transitionStatus: operator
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
};

export const extensionRouter = {
  listRevisions: base
    .input(z.object({ extensionId: z.string().min(1).optional() }).optional())
    .handler(({ input, context }) => context.extensions?.listRevisions(input?.extensionId) ?? []),
  saveDraft: operator
    .input(z.object({ manifest: z.record(z.string(), z.unknown()) }))
    .handler(({ input, context }) =>
      requireDep(context.extensions, "Extension registry").saveDraft(
        input.manifest,
        context.principal.actorId,
        context.principal,
      ),
    ),
  validate: operator
    .input(z.object({ extensionId: z.string().min(1), version: z.number().int().positive() }))
    .handler(({ input, context }) =>
      requireDep(context.extensions, "Extension registry").validateDraft(
        input.extensionId,
        input.version,
      ),
    ),
  activate: operator
    .input(z.object({ extensionId: z.string().min(1), version: z.number().int().positive() }))
    .handler(({ input, context }) =>
      requireDep(context.extensions, "Extension registry").activate(
        input.extensionId,
        input.version,
        context.principal.actorId,
        context.principal,
      ),
    ),
  rollback: operator
    .input(z.object({ extensionId: z.string().min(1), targetVersion: z.number().int().positive() }))
    .handler(({ input, context }) =>
      requireDep(context.extensions, "Extension registry").rollback(
        input.extensionId,
        input.targetVersion,
        context.principal.actorId,
        context.principal,
      ),
    ),
  disable: operator
    .input(z.object({ extensionId: z.string().min(1) }))
    .handler(({ input, context }) => ({
      ok: requireDep(context.extensions, "Extension registry").disable(
        input.extensionId,
        context.principal.actorId,
        context.principal,
      ),
    })),
};

const viewEntry = z.strictObject({
  sessionId: z.string().min(1).max(200),
  viewId: z.custom<string>(isPluginViewId),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
});
type ViewCall = { pluginName: string; operationId: string; entry: z.infer<typeof viewEntry> };
function entryKey(actor: string, call: ViewCall) {
  const { sessionId, viewId, sourceHash } = call.entry;
  return (
    "view:" +
    computeCanonicalArgsHash([
      actor,
      sessionId,
      call.pluginName,
      viewId,
      sourceHash,
      call.operationId,
    ])
  );
}
// Cover the asynchronous approval interval before ChangeSet reserves its durable key.
const pendingEntries = new WeakMap<ChangeSetEngine, Set<string>>();
function pendingFor(engine: ChangeSetEngine) {
  let keys = pendingEntries.get(engine);
  if (!keys) {
    keys = new Set();
    pendingEntries.set(engine, keys);
  }
  return keys;
}
function entryStatus(engine: ChangeSetEngine, key: string) {
  if (pendingFor(engine).has(key)) return "pending" as const;
  const attempt = engine.latestAttempt(key);
  if (attempt?.outcome === "in_flight" || attempt?.status === "running") return "pending" as const;
  return attempt?.outcome ?? null;
}

// Only the host can advance an entry. Rejected attempts remain auditable;
// an unresolved write cannot be bypassed with a new token or edited input.
function reserveAttempt(engine: ChangeSetEngine, key: string) {
  const status = entryStatus(engine, key);
  if (status && status !== "rejected" && status !== "not_attempted")
    throw new AppError("CONFLICT", "This submission already has an execution record");
  const previous = engine.latestAttempt(key)?.key;
  let next = key;
  if (previous) {
    const ordinal = previous === key ? 1 : Number(previous.slice(key.length + 1)) + 1;
    if (!Number.isSafeInteger(ordinal) || ordinal > 999999999)
      throw new AppError("CONFLICT", "Invalid submission attempt");
    next = `${key}:${String(ordinal).padStart(9, "0")}`;
  }
  pendingFor(engine).add(key);
  return next;
}

export const pluginRouter = {
  submissionStatus: operator
    .input(
      z.strictObject({
        pluginName: z.string().min(1).max(120),
        operationId: z.string().min(1).max(180),
        entry: viewEntry,
      }),
    )
    .handler(({ context, input }) => {
      context.bridge.assertSessionAccess(input.entry.sessionId, context.principal);
      if (!context.pluginHost?.ownsOperation(input.pluginName, input.operationId))
        throw new AppError("UNAUTHORIZED", "Inactive plugin operation");
      return entryStatus(
        requireDep(context.changesets, "ChangeSet engine"),
        entryKey(context.principal.actorId, input),
      );
    }),
  list: base.handler(({ context }) => ({
    active: (context.pluginHost?.listActivated() ?? []).map((p) => ({
      name: p.name,
      version: p.version,
      title: p.title,
      operationCount: p.operationCount,
      connectorCount: p.connectorCount,
      uiActionCount: p.uiActionCount,
      activatedAt: p.activatedAt,
    })),
    issues: context.pluginIssues ?? [],
    installed: context.pluginManager?.listInstalled() ?? [],
    available: hasRole(context.principal, "admin")
      ? (context.pluginManager?.listAvailable() ?? [])
      : [],
    webPlugins: context.pluginManager?.listWebPlugins() ?? [],
    restartRequired: context.pluginManager?.isRestartRequired() ?? false,
  })),
  webList: base.handler(({ context }) => context.pluginManager?.listWebPlugins() ?? []),
  install: admin
    .input(z.object({ dir: z.string().trim().min(1).max(500) }))
    .handler(async ({ input, context }) => {
      const manager = requireDep(context.pluginManager, "PluginManager");
      if (
        !context.consumePluginSelection?.(input.dir) &&
        !manager.listAvailable().some((entry) => entry.sourceDir === input.dir)
      ) {
        throw new AppError("BAD_REQUEST", "请通过系统文件夹选择器选择插件目录。");
      }
      return manager.hotInstallFromDir(input.dir, {
        actorId: context.principal.actorId,
      });
    }),
  setEnabled: admin
    .input(z.object({ name: z.string().trim().min(1).max(120), enabled: z.boolean() }))
    .handler(async ({ input, context }) => {
      const manager = requireDep(context.pluginManager, "PluginManager");
      const result = manager.setEnabled(input.name, input.enabled, {
        actorId: context.principal.actorId,
      });
      await manager.whenComponentsReady(input.name);
      return result;
    }),
  remove: admin
    .input(z.object({ name: z.string().trim().min(1).max(120) }))
    .handler(async ({ input, context }) => {
      const manager = requireDep(context.pluginManager, "PluginManager");
      const result = manager.remove(input.name, { actorId: context.principal.actorId });
      await manager.whenComponentsReady(input.name);
      return result;
    }),
  installCli: admin
    .input(
      z.strictObject({
        pluginName: z.string().trim().min(1).max(120),
        dependencyId: z.string().trim().min(1).max(64),
      }),
    )
    .handler(({ input, context }) => {
      const host = requireDep(context.pluginHost, "PluginHost");
      return host.installCliDependency(input.pluginName, input.dependencyId, {
        actorId: context.principal.actorId,
      });
    }),
  invokeOperation: operator
    .input(
      z.object({
        pluginName: z.string().trim().min(1).max(120),
        operationId: z.string().trim().min(1).max(180),
        input: z.unknown().optional(),
        entry: viewEntry.optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      const host = requireDep(context.pluginHost, "PluginHost");
      const operations = requireDep(context.operations, "OperationRegistry");
      if (context.pluginManager && !context.pluginManager.isPluginEnabled(input.pluginName)) {
        throw new AppError("CONFLICT", `Plugin "${input.pluginName}" is currently disabled`);
      }
      if (!host.ownsOperation(input.pluginName, input.operationId)) {
        throw new AppError(
          "UNAUTHORIZED",
          `Operation "${input.operationId}" is not owned by active plugin "${input.pluginName}"`,
        );
      }
      const effectiveRisk = operations.computeEffectiveRiskLevel(input.operationId);
      if (operationPolicy(effectiveRisk).needsApproval && !hasRole(context.principal, "approver")) {
        throw new AppError(
          "UNAUTHORIZED",
          `Role "approver" is required to run "${input.operationId}" (${effectiveRisk})`,
        );
      }
      const startedAt = Date.now();
      const policy = operationPolicy(effectiveRisk);
      const isReadOnly = policy.isReadOnly;
      const scope = `plugin:${input.pluginName}`;
      const approval = policy.needsApproval
        ? context.bridge.pluginApprovalContext(context.principal)
        : undefined;
      let result: Awaited<ReturnType<typeof operations.execute>>;
      const key = input.entry
        ? entryKey(context.principal.actorId, { ...input, entry: input.entry })
        : undefined;
      let attemptKey: string | undefined;
      if (key) {
        if (!approval || approval.sessionId !== input.entry?.sessionId)
          throw new AppError(
            "CONFLICT",
            "View session changed or operation does not require approval",
          );
        attemptKey = reserveAttempt(requireDep(context.changesets, "ChangeSet engine"), key);
      }
      try {
        if (approval) {
          const guarded = await executeGuardedOperation({
            ...approval,
            idempotencyKey: attemptKey,
            operations,
            principal: context.principal,
            scope,
            operationId: input.operationId,
            rawInput: input.input ?? {},
            approvals: requireDep(context.approvals, "Persistent approval store"),
            changesets: requireDep(context.changesets, "ChangeSet engine"),
          });
          result =
            "summaryText" in guarded
              ? {
                  outcome: guarded.outcome,
                  errorMessage:
                    key && guarded.approvalId && guarded.outcome === "rejected"
                      ? "审批已取消或超时，未执行变更。请核对后重新预览。"
                      : guarded.summaryText,
                }
              : guarded;
        } else {
          result = await operations.execute(input.operationId, input.input ?? {}, {
            principal: context.principal,
            scope,
          });
        }
      } catch (err) {
        if (!isReadOnly) {
          // A preflight exception cannot be settled as an unknown dispatch.
          // Only claim non-execution when backed by the durable reservation.
          const attempt =
            key && context.changesets ? context.changesets.latestAttempt(key) : undefined;
          const notSent =
            attemptKey && (attempt?.key !== attemptKey || attempt.outcome === "not_attempted");
          context.audit?.record({
            actorId: context.principal.actorId,
            action: "plugin.invoke_operation",
            targetUri: `coco:${input.pluginName}:op/${input.operationId}`,
            outcome: notSent ? "denied" : "unknown",
            cliName: input.pluginName,
            commandPath: input.operationId,
            mode: "execute",
            durationMs: Date.now() - startedAt,
            detail: {
              riskLevel: effectiveRisk,
              error: err instanceof Error ? err.message : String(err),
            },
          });
          if (notSent)
            return {
              outcome: "rejected" as const,
              errorMessage: "提交前核验失败，未执行变更。请检查连接和输入后重新预览。",
            };
          return {
            outcome: "unknown" as const,
            errorMessage: err instanceof Error ? err.message : String(err),
            recoveryHint: `操作 "${input.operationId}" 执行结果不确定，请先只读核实，切勿盲目重试。`,
          };
        }
        throw err;
      } finally {
        if (key && context.changesets) pendingFor(context.changesets).delete(key);
      }
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "plugin.invoke_operation",
        targetUri: `coco:${input.pluginName}:op/${input.operationId}`,
        outcome:
          result.outcome === "unknown"
            ? "unknown"
            : result.outcome === "rejected"
              ? "denied"
              : "ok",
        cliName: input.pluginName,
        commandPath: input.operationId,
        mode: isReadOnly ? "read" : "execute",
        durationMs: Date.now() - startedAt,
        detail: { riskLevel: effectiveRisk },
      });
      return result;
    }),
};

export const mcpRouter = {
  getPolicy: base.handler(
    ({ context }) => context.mcpPolicy?.get() ?? { ...DEFAULT_MCP_APPROVAL_POLICY },
  ),
  setPolicy: admin.input(McpApprovalPolicySchema).handler(({ input, context }) => {
    const store = requireDep(context.mcpPolicy, "McpPolicyStore");
    const updated = store.set(input);
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "mcp.policy_update",
      targetUri: "coco:mcp:policy",
      outcome: "ok",
      detail: { defaultMode: updated.defaultMode },
    });
    return updated;
  }),
  status: base.handler(({ context }) => ({
    servers: context.mcpHost?.listStatus() ?? [],
    toolCount: context.mcpHost?.listTools().length ?? 0,
    hookPlugins: context.pluginHooks?.listRegistered() ?? [],
    hooks: context.pluginHooks?.listDetailed() ?? [],
  })),
  listServerTools: base
    .input(
      z.object({
        pluginName: z.string().trim().min(1).max(120),
        serverName: z.string(),
      }),
    )
    .handler(({ input, context }) =>
      (context.mcpHost?.listServerTools(input.pluginName, input.serverName) ?? []).map((t) => ({
        toolName: t.toolName,
        originalName: t.originalName,
        description: t.description,
        risk: t.risk,
      })),
    ),
  listUserServers: base.handler(({ context }) => context.mcpUserConfig?.listUserServers() ?? []),
  saveUserServer: admin.input(UserMcpServerEntrySchema).handler(async ({ input, context }) => {
    const store = requireDep(context.mcpUserConfig, "UserMcpHooksConfigStore");
    const saved = store.saveUserServer(input);
    const serverStatus = context.mcpHost
      ? await context.mcpHost.activateUserServer(saved.name, saved.config, saved.enabled)
      : null;
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "mcp.user_server_save",
      targetUri: `coco:mcp:user/${saved.name}`,
      outcome: "ok",
      detail: { type: saved.config.type, enabled: saved.enabled },
    });
    return { entry: saved, status: serverStatus };
  }),
  removeUserServer: admin
    .input(z.object({ name: z.string().trim().min(1).max(64) }))
    .handler(async ({ input, context }) => {
      const store = requireDep(context.mcpUserConfig, "UserMcpHooksConfigStore");
      const removed = store.removeUserServer(input.name);
      await context.mcpHost?.deactivateUserServer(input.name);
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "mcp.user_server_remove",
        targetUri: `coco:mcp:user/${input.name}`,
        outcome: removed ? "ok" : "error",
      });
      return { ok: removed };
    }),
  reconnectServer: admin
    .input(
      z.object({
        pluginName: z.string().trim().min(1).max(120),
        serverName: z.string(),
      }),
    )
    .handler(async ({ input, context }) => {
      const host = requireDep(context.mcpHost, "McpHost");
      const status = await host.reconnectServer(input.pluginName, input.serverName);
      if (!status) {
        throw new AppError(
          "NOT_FOUND",
          `MCP server not found: "${input.pluginName}/${input.serverName}"`,
        );
      }
      return status;
    }),
  listUserHooks: base.handler(({ context }) => context.mcpUserConfig?.listUserHooks() ?? []),
  saveUserHook: admin.input(SaveUserHookRuleInputSchema).handler(({ input, context }) => {
    const store = requireDep(context.mcpUserConfig, "UserMcpHooksConfigStore");
    const saved = store.saveUserHook(input);
    context.pluginHooks?.setUserRules(store.listUserHooks());
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "hook.user_rule_save",
      targetUri: `coco:hook:${saved.id}`,
      outcome: "ok",
      detail: { eventName: saved.eventName, command: saved.command, enabled: saved.enabled },
    });
    return saved;
  }),
  removeUserHook: admin
    .input(z.object({ id: z.string().trim().min(1).max(128) }))
    .handler(({ input, context }) => {
      const store = requireDep(context.mcpUserConfig, "UserMcpHooksConfigStore");
      const removed = store.removeUserHook(input.id);
      context.pluginHooks?.setUserRules(store.listUserHooks());
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "hook.user_rule_remove",
        targetUri: `coco:hook:${input.id}`,
        outcome: removed ? "ok" : "error",
      });
      return { ok: removed };
    }),
};
