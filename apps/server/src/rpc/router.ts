import { eventIterator, ORPCError, os, type RouterClient } from "@orpc/server";
import { z } from "zod";
import { safeEqual } from "../auth.js";
import type { CocoBridge } from "../bridge.js";
import { AppError } from "../errors.js";
import type { ProviderController } from "../providers.js";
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
  authenticated: boolean;
  accessToken: string | null;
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
  if (!context.authenticated) {
    throw new ORPCError("UNAUTHORIZED", { message: "Authentication required" });
  }
  return next({ context });
});

export const appRouter = {
  auth: {
    status: base.handler(({ context }) => ({
      authenticated: context.authenticated,
      authRequired: Boolean(context.accessToken),
    })),
    login: base.input(z.object({ token: z.string().min(1) })).handler(({ input, context }) => {
      if (!context.accessToken) {
        return { authenticated: true };
      }
      if (!safeEqual(input.token, context.accessToken)) {
        throw new AppError("UNAUTHORIZED", "Invalid access token");
      }
      context.setAuthCookie(context.accessToken);
      return { authenticated: true };
    }),
    logout: base.handler(({ context }) => {
      context.clearAuthCookie();
      return { authenticated: !context.accessToken };
    }),
  },

  session: {
    list: authed.handler(({ context }) => context.bridge.listSessions()),
    create: authed
      .input(CreateSessionInputSchema.optional())
      .handler(({ input, context }) => context.bridge.createSession(input)),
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
      .handler(({ input, context }) => context.bridge.deleteSession(input.sessionId)),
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
    reset: authed.handler(({ context }) => context.bridge.reset()),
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
    submit: authed
      .input(ActionInputSchema)
      .handler(({ input, context }) => context.bridge.submitAction(input)),
  },

  model: {
    list: authed.handler(({ context }) => context.bridge.listModels()),
    select: authed
      .input(SelectModelInputSchema)
      .handler(({ input, context }) => context.bridge.selectModel(input)),
  },

  provider: {
    list: authed.handler(({ context }) => context.providers.list()),
    setApiKey: authed
      .input(SetApiKeyInputSchema)
      .handler(({ input, context }) => context.providers.setApiKey(input.providerId, input.apiKey)),
    logout: authed
      .input(z.object({ providerId: z.literal("deepseek") }))
      .handler(({ input, context }) => context.providers.logout(input.providerId)),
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
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  CreateSessionInput,
  DispatchQueuedInput,
  ModelInfo,
  PinSessionInput,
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
  ThinkingLevel,
  ToolCallView,
  TurnFailure,
  TurnFailureReason,
  UiActionMeta,
  UiActionPayload,
  WithdrawQueuedInput,
  WithdrawQueuedOutcome,
  WithdrawQueuedResult,
} from "./types.js";
