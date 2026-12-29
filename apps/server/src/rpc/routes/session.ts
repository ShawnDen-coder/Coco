import { z } from "zod";
import {
  ArchiveSessionInputSchema,
  CreateSessionInputSchema,
  PinSessionInputSchema,
  RenameSessionInputSchema,
} from "../types.js";
import { authed } from "./shared.js";

export const sessionRouter = {
  list: authed.handler(({ context }) => context.bridge.listSessions()),
  create: authed.input(CreateSessionInputSchema.optional()).handler(async ({ input, context }) => {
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
};
