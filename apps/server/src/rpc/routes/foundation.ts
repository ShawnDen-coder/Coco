import { z } from "zod";
import { MAX_LIST_LIMIT, MAX_RUN_LIST_LIMIT } from "../../constants.js";
import { authed, operator, requireDep } from "./shared.js";

export const connectorRouter = {
  listHealth: authed.handler(({ context }) => context.connectors?.listHealth() ?? []),
};

export const datasetRouter = {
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
};

export const schedulerRouter = {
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
    .handler(({ input, context }) => context.scheduler?.listRuns(input?.jobId, input?.limit) ?? []),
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
        assertSessionAccess: (id) => context.bridge.assertSessionAccess(id, context.principal),
        offset: input.offset,
        limit: input.limit,
      }),
    ),
};
