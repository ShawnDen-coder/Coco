import { z } from "zod";
import { MAX_LIST_LIMIT, MAX_RUN_LIST_LIMIT } from "../../constants.js";
import { AppError } from "../../errors.js";
import {
  MisfirePolicySchema,
  ScheduledModelSchema,
  ScheduleTargetModeSchema,
  ScheduleTriggerSchema,
} from "../../types/primitives.js";
import {
  exportVaultSnapshot,
  inspectVaultStatus,
  readVaultUiPrefs,
  VaultUiPrefsSchema,
  writeVaultUiPrefs,
} from "../../vault.js";
import { admin, base, operator, requireDep } from "./shared.js";

export const connectorRouter = {
  listHealth: base.handler(({ context }) => context.connectors?.listHealth() ?? []),
};

export const datasetRouter = {
  list: base.handler(({ context }) => context.datasets?.listDatasets() ?? []),
  getRows: base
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
};

export const schedulerRouter = {
  listJobs: base.handler(({ context }) => context.scheduler?.listJobs() ?? []),
  listRuns: base
    .input(
      z
        .object({
          jobId: z.string().min(1).optional(),
          limit: z.number().int().positive().max(MAX_RUN_LIST_LIMIT).optional(),
        })
        .optional(),
    )
    .handler(({ input, context }) => context.scheduler?.listRuns(input?.jobId, input?.limit) ?? []),
  upsertJob: operator
    .input(
      z.object({
        jobId: z.string().trim().min(1).max(120).optional(),
        approvalId: z.string().trim().min(1).optional(),
        title: z.string().trim().min(1).max(120),
        prompt: z.string().trim().min(1).max(20_000),
        model: ScheduledModelSchema.nullable().optional(),
        targetMode: ScheduleTargetModeSchema.default("new_session"),
        targetSessionId: z.string().trim().min(1).nullable().optional(),
        trigger: ScheduleTriggerSchema,
        misfirePolicy: MisfirePolicySchema,
        enabled: z.boolean().optional(),
        staleAfterMs: z.number().int().positive().optional(),
      }),
    )
    .handler(({ input, context }) => {
      const scheduler = requireDep(context.scheduler, "Scheduler");
      const existing = input.jobId
        ? scheduler.listJobs().find((j) => j.jobId === input.jobId)
        : undefined;
      const pendingApproval =
        input.approvalId && context.approvals ? context.approvals.get(input.approvalId) : null;
      const job = scheduler.upsertJob({
        jobId: input.jobId,
        title: input.title,
        prompt: input.prompt,
        model: input.model ?? null,
        targetMode: input.targetMode,
        targetSessionId: input.targetSessionId ?? null,
        ownerActorId: existing?.ownerActorId ?? context.principal.actorId,
        trigger: input.trigger,
        misfirePolicy: input.misfirePolicy,
        enabled: input.enabled ?? existing?.enabled ?? true,
        staleAfterMs: input.staleAfterMs ?? existing?.staleAfterMs,
      });
      if (
        input.approvalId &&
        context.approvals &&
        pendingApproval &&
        pendingApproval.kind === "schedule_change" &&
        pendingApproval.status === "pending"
      ) {
        context.approvals.resolve({
          approvalId: pendingApproval.approvalId,
          targetScope: pendingApproval.targetScope,
          decision: "approve",
          expectedCanonicalArgsHash: pendingApproval.canonicalArgsHash,
          actor: context.principal,
        });
        context.bridge.notifyPersistentApprovalSettled(pendingApproval.approvalId, true, job.jobId);
      }
      context.audit?.record({
        actorId: context.principal.actorId,
        ownerActorId: job.ownerActorId,
        action: "scheduler.upsertJob",
        targetUri: `coco:job:${job.jobId}`,
        outcome: "ok",
        ...(input.approvalId ? { approvalId: input.approvalId } : {}),
        detail: {
          title: job.title,
          targetMode: job.targetMode,
          targetSessionId: job.targetSessionId,
          trigger: job.trigger,
          misfirePolicy: job.misfirePolicy,
          enabled: job.enabled,
          created: !existing,
        },
      });
      return job;
    }),
  deleteJob: operator
    .input(z.object({ jobId: z.string().min(1) }))
    .handler(({ input, context }) => {
      const deleted = requireDep(context.scheduler, "Scheduler").deleteJob(input.jobId);
      context.audit?.record({
        actorId: context.principal.actorId,
        ownerActorId: deleted.ownerActorId,
        action: "scheduler.deleteJob",
        targetUri: `coco:job:${deleted.jobId}`,
        outcome: "ok",
        detail: { title: deleted.title },
      });
      return { jobId: deleted.jobId, deleted: true as const };
    }),
  triggerManual: operator
    .input(z.object({ jobId: z.string().min(1) }))
    .handler(({ input, context }) =>
      requireDep(context.scheduler, "Scheduler").triggerManual(
        input.jobId,
        context.principal.actorId,
      ),
    ),
  setEnabled: operator
    .input(z.object({ jobId: z.string().min(1), enabled: z.boolean() }))
    .handler(({ input, context }) => {
      const job = requireDep(context.scheduler, "Scheduler").setEnabled(input.jobId, input.enabled);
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
};

export const dataRefRouter = {
  getPage: base
    .input(
      z.object({
        dataRef: z.string().min(1),
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
      }),
    )
    .handler(({ input, context }) =>
      requireDep(context.dataSnapshots, "Data snapshot store").readPage(input.dataRef, {
        assertSessionAccess: (id) => context.bridge.assertSessionAccess(id, context.principal),
        offset: input.offset,
        limit: input.limit,
      }),
    ),
};

export const vaultRouter = {
  status: base.handler(({ context }) => {
    const dataDir = requireDep(context.dataDir, "Vault dataDir");
    const secretsDir = requireDep(context.secretsDir, "Vault secretsDir");
    const pluginStateRootDir = requireDep(context.pluginStateRootDir, "Vault pluginStateDir");
    return inspectVaultStatus({
      dataDir,
      secretsDir,
      pluginStateRootDir,
      folders: context.folders,
      pluginHost: context.pluginHost,
    });
  }),
  getPrefs: base.handler(({ context }) => {
    const dataDir = requireDep(context.dataDir, "Vault dataDir");
    return readVaultUiPrefs(dataDir);
  }),
  savePrefs: operator.input(VaultUiPrefsSchema).handler(({ input, context }) => {
    const dataDir = requireDep(context.dataDir, "Vault dataDir");
    return writeVaultUiPrefs(dataDir, input);
  }),
  exportSnapshot: admin
    .input(z.strictObject({ destDir: z.string().trim().min(1).max(1024) }))
    .handler(async ({ input, context }) => {
      if (!context.consumeExportSelection?.(input.destDir)) {
        throw new AppError("BAD_REQUEST", "请通过系统文件夹选择器选择导出目录。");
      }
      const dataDir = requireDep(context.dataDir, "Vault dataDir");
      const domainDb = requireDep(context.domainDb, "Domain database");
      const result = await exportVaultSnapshot({
        domainDb,
        dataDir,
        destRootDir: input.destDir,
        folders: context.folders,
      });
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "vault.exportSnapshot",
        targetUri: "coco:vault:current",
        outcome: "ok",
        detail: { includedEntries: result.includedEntries },
      });
      return result;
    }),
};
