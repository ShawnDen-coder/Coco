import { eventIterator } from "@orpc/server";
import { z } from "zod";
import {
  ActionInputSchema,
  CocoEventSchema,
  DispatchQueuedInputSchema,
  SendInputSchema,
  WithdrawQueuedInputSchema,
} from "../types.js";
import { authed, operator, requireDep } from "./shared.js";

export const chatRouter = {
  getSnapshot: authed
    .input(z.object({ sessionId: z.string().min(1).max(128).optional() }).optional())
    .handler(({ input, context }) =>
      context.bridge.getSnapshotOrLoad
        ? context.bridge.getSnapshotOrLoad(input?.sessionId, context.principal)
        : context.bridge.getSnapshot(input?.sessionId),
    ),
  send: operator
    .input(SendInputSchema)
    .handler(({ input, context }) => context.bridge.send(input, undefined, context.principal)),
  withdrawQueued: operator
    .input(WithdrawQueuedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.withdrawQueued(input.sessionId, input.itemId, context.principal),
    ),
  dispatchQueued: operator
    .input(DispatchQueuedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.dispatchQueued(
        input.sessionId,
        input.itemId,
        input.mode,
        input.capabilities,
        context.principal,
      ),
    ),
  stop: operator
    .input(z.object({ sessionId: z.string().min(1).max(128).optional() }).optional())
    .handler(async ({ input, context }) => {
      await context.bridge.stop(input?.sessionId, context.principal);
      return { ok: true };
    }),
  reset: operator.handler(async ({ context }) => {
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
        focusSessionId: z.string().min(1).max(128).optional(),
      }),
    )
    .output(eventIterator(CocoEventSchema))
    .handler(async function* ({ input, context, signal }) {
      yield* context.bridge.subscribe(input.afterSeq, signal, input.focusSessionId);
    }),
};

export const actionRouter = {
  submit: operator.input(ActionInputSchema).handler(async ({ input, context }) => {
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
  runUi: operator
    .input(
      z.object({
        sessionId: z.string().min(1).max(128),
        actionId: z.string().min(1).max(200),
        actionType: z.string().min(1).max(200),
        cardId: z.string().min(1).max(200).optional(),
        operationId: z.string().min(1).max(200).optional(),
        targetScope: z.string().min(1).max(200).optional(),
        entityUris: z.array(z.string().min(1).max(300)).max(100).optional(),
        expectedPreimageHash: z.string().min(1).max(128).optional(),
        approvalId: z.string().min(1).max(128).optional(),
        label: z.string().max(200).optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .handler(({ input, context }) =>
      requireDep(context.uiActions, "UI action registry").execute({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        operationId: input.operationId,
        targetScope: input.targetScope,
        entityUris: input.entityUris,
        expectedPreimageHash: input.expectedPreimageHash,
        approvalId: input.approvalId,
        label: input.label,
        params: input.params ?? {},
        actor: context.principal,
      }),
    ),
  verifyUi: operator
    .input(
      z.object({
        sessionId: z.string().min(1).max(128),
        actionId: z.string().min(1).max(200),
        targetScope: z.string().min(1).max(200).optional(),
      }),
    )
    .handler(({ input, context }) =>
      requireDep(context.uiActions, "UI action registry").verifyUnknown({
        sessionId: input.sessionId,
        actionId: input.actionId,
        targetScope: input.targetScope,
        actor: context.principal,
      }),
    ),
  listUiStates: authed
    .input(z.object({ sessionId: z.string().min(1).max(128) }))
    .handler(({ input, context }) => context.uiActions?.listStates(input.sessionId) ?? []),
};
