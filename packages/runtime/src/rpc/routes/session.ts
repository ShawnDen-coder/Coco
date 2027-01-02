import { z } from "zod";
import {
  ArchiveSessionInputSchema,
  CreateFolderInputSchema,
  CreateSessionInputSchema,
  ForkSessionInputSchema,
  MoveSessionToFolderInputSchema,
  PinMessageInputSchema,
  PinSessionInputSchema,
  RenameFolderInputSchema,
  RenameSessionInputSchema,
  SetFolderCollapsedInputSchema,
} from "../types.js";
import { base, operator } from "./shared.js";

export const sessionRouter = {
  list: base.handler(({ context }) => context.bridge.listSessions(context.principal)),
  create: operator
    .input(CreateSessionInputSchema.optional())
    .handler(async ({ input, context }) => {
      const res = await context.bridge.createSession(input, context.principal);
      if (res.reused) return res;
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "session.create",
        targetUri: `coco:session:${res.sessionId}`,
        outcome: "ok",
      });
      return res;
    }),
  select: base
    .input(z.object({ sessionId: z.string().min(1) }))
    .handler(({ input, context }) =>
      context.bridge.selectSession(input.sessionId, context.principal),
    ),
  rename: operator
    .input(RenameSessionInputSchema)
    .handler(({ input, context }) =>
      context.bridge.renameSession(input.sessionId, input.title, context.principal),
    ),
  archive: operator
    .input(ArchiveSessionInputSchema)
    .handler(({ input, context }) =>
      context.bridge.archiveSession(input.sessionId, input.archived, context.principal),
    ),
  pin: operator
    .input(PinSessionInputSchema)
    .handler(({ input, context }) =>
      context.bridge.pinSession(input.sessionId, input.pinned, context.principal),
    ),
  pinMessage: operator
    .input(PinMessageInputSchema)
    .handler(({ input, context }) =>
      context.bridge.pinMessage(input.sessionId, input.historyId, context.principal),
    ),
  fork: operator.input(ForkSessionInputSchema).handler(async ({ input, context }) => {
    const res = await context.bridge.forkSession(input, context.principal);
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "session.fork",
      targetUri: `coco:session:${res.sessionId}`,
      outcome: "ok",
      detail: { fromSessionId: input.sessionId, mode: input.mode },
    });
    return res;
  }),
  delete: operator
    .input(z.object({ sessionId: z.string().min(1) }))
    .handler(async ({ input, context }) => {
      const res = await context.bridge.deleteSession(input.sessionId, context.principal);
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "session.delete",
        targetUri: `coco:session:${input.sessionId}`,
        outcome: "ok",
      });
      return res;
    }),
  markRead: base
    .input(z.object({ sessionId: z.string().min(1) }))
    .handler(({ input, context }) =>
      context.bridge.markSessionRead(input.sessionId, context.principal),
    ),
  moveToFolder: operator
    .input(MoveSessionToFolderInputSchema)
    .handler(({ input, context }) =>
      context.bridge.moveSessionToFolder(input.sessionId, input.folderId, context.principal),
    ),
};

export const folderRouter = {
  list: base.handler(({ context }) => context.bridge.listFolders()),
  create: operator
    .input(CreateFolderInputSchema)
    .handler(({ input, context }) => context.bridge.createFolder(input.name)),
  rename: operator
    .input(RenameFolderInputSchema)
    .handler(({ input, context }) => context.bridge.renameFolder(input.folderId, input.name)),
  setCollapsed: operator
    .input(SetFolderCollapsedInputSchema)
    .handler(({ input, context }) =>
      context.bridge.setFolderCollapsed(input.folderId, input.collapsed),
    ),
  delete: operator
    .input(z.object({ folderId: z.string().min(1) }))
    .handler(({ input, context }) => context.bridge.deleteFolder(input.folderId)),
};
