import { eventIterator } from "@orpc/server";
import { z } from "zod";
import {
  ActionInputSchema,
  CocoEventSchema,
  DispatchQueuedInputSchema,
  SendInputSchema,
  WithdrawQueuedInputSchema,
} from "../types.js";
import { authed, requireDep } from "./shared.js";

export const chatRouter = {
  getSnapshot: authed
    .input(z.object({ sessionId: z.string().min(1).optional() }).optional())
    .handler(({ input, context }) => context.bridge.getSnapshot(input?.sessionId)),
  send: authed.input(SendInputSchema).handler(({ input, context }) => context.bridge.send(input)),
  withdrawQueued: authed
    .input(WithdrawQueuedInputSchema)
    .handler(({ input, context }) => context.bridge.withdrawQueued(input.sessionId, input.itemId)),
  dispatchQueued: authed
    .input(DispatchQueuedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.dispatchQueued(input.sessionId, input.itemId, input.mode, input.capabilities),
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
};

export const actionRouter = {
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
        cardId: z.string().min(1).optional(),
        operationId: z.string().min(1).optional(),
        targetScope: z.string().min(1).optional(),
        entityUris: z.array(z.string().min(1)).optional(),
        expectedPreimageHash: z.string().min(1).optional(),
        approvalId: z.string().min(1).optional(),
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
  verifyUi: authed
    .input(
      z.object({
        sessionId: z.string().min(1),
        actionId: z.string().min(1),
        targetScope: z.string().min(1).optional(),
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
    .input(z.object({ sessionId: z.string().min(1) }))
    .handler(({ input, context }) => context.uiActions?.listStates(input.sessionId) ?? []),
};
