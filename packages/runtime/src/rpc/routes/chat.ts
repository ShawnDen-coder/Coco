import { eventIterator } from "@orpc/server";
import { z } from "zod";
import { importAttachment } from "../../attachments.js";
import {
  ActionInputSchema,
  CocoEventSchema,
  DispatchQueuedInputSchema,
  RemoveQueuedInputSchema,
  ReorderQueuedInputSchema,
  SendInputSchema,
  UpdateQueuedInputSchema,
  WithdrawQueuedInputSchema,
} from "../types.js";
import { base, operator, requireDep } from "./shared.js";

export const chatRouter = {
  importAttachment: operator
    .input(z.object({ file: z.file() }))
    .handler(({ input, context }) => importAttachment(context.inboxDir, input.file)),
  getSnapshot: base
    .input(z.object({ sessionId: z.string().min(1).max(128).optional() }).optional())
    .handler(({ input, context }) =>
      context.bridge.getSnapshotOrLoad(input?.sessionId, context.principal),
    ),
  getTurnDebugContext: base
    .input(z.object({ sessionId: z.string().min(1).max(128).optional() }).optional())
    .handler(({ input, context }) =>
      context.bridge.getTurnDebugContext(input?.sessionId, context.principal),
    ),
  send: operator
    .input(SendInputSchema)
    .handler(({ input, context }) => context.bridge.send(input, undefined, context.principal)),
  withdrawQueued: operator
    .input(WithdrawQueuedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.withdrawQueued(input.sessionId, input.itemId, context.principal),
    ),
  reorderQueued: operator
    .input(ReorderQueuedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.reorderQueued(
        input.sessionId,
        input.itemId,
        input.targetIndex,
        context.principal,
      ),
    ),
  updateQueued: operator
    .input(UpdateQueuedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.updateQueued(input.sessionId, input.itemId, input.text, context.principal),
    ),
  removeQueued: operator
    .input(RemoveQueuedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.removeQueued(input.sessionId, input.itemId, context.principal),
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
  subscribe: base
    .input(
      z.object({
        afterSeq: z.number().int().nonnegative().optional(),
        focusSessionId: z.string().min(1).max(128).optional(),
      }),
    )
    .output(eventIterator(CocoEventSchema))
    .handler(async function* ({ input, context, signal }) {
      yield* context.bridge.subscribe(
        input.afterSeq,
        signal,
        input.focusSessionId,
        context.principal,
      );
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
    .handler(({ input, context }) => {
      context.bridge.assertSessionAccess(input.sessionId, context.principal);
      return requireDep(context.uiActions, "UI action registry").execute({
        ...input,
        params: input.params ?? {},
        actor: context.principal,
      });
    }),
  verifyUi: operator
    .input(
      z.object({
        sessionId: z.string().min(1).max(128),
        actionId: z.string().min(1).max(200),
        targetScope: z.string().min(1).max(200).optional(),
      }),
    )
    .handler(({ input, context }) => {
      context.bridge.assertSessionAccess(input.sessionId, context.principal);
      return requireDep(context.uiActions, "UI action registry").verifyUnknown({
        sessionId: input.sessionId,
        actionId: input.actionId,
        targetScope: input.targetScope,
        actor: context.principal,
      });
    }),
  listUiStates: base
    .input(z.object({ sessionId: z.string().min(1).max(128) }))
    .handler(({ input, context }) => {
      context.bridge.assertSessionAccess(input.sessionId, context.principal);
      return context.uiActions?.listStates(input.sessionId) ?? [];
    }),
};
