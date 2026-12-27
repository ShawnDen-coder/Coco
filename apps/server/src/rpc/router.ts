import { eventIterator, ORPCError, os, type RouterClient } from "@orpc/server";
import { z } from "zod";
import { safeEqual } from "../auth.js";
import type { CocoBridge } from "../bridge.js";
import { AppError } from "../errors.js";
import type { ProviderController } from "../providers.js";
import {
  ActionInputSchema,
  CocoEventSchema,
  SelectModelInputSchema,
  SendInputSchema,
  SetApiKeyInputSchema,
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

  chat: {
    getSnapshot: authed.handler(({ context }) => context.bridge.getSnapshot()),
    send: authed.input(SendInputSchema).handler(({ input, context }) => context.bridge.send(input)),
    stop: authed.handler(async ({ context }) => {
      await context.bridge.stop();
      return { ok: true };
    }),
    reset: authed.handler(({ context }) => context.bridge.reset()),
    subscribe: authed
      .input(z.object({ afterSeq: z.number().int().nonnegative().optional() }))
      .output(eventIterator(CocoEventSchema))
      .handler(async function* ({ input, context, signal }) {
        yield* context.bridge.subscribe(input.afterSeq, signal);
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
      .input(z.object({ providerId: z.string().min(1) }))
      .handler(({ input, context }) => context.providers.logout(input.providerId)),
    startOAuth: authed
      .input(z.object({ providerId: z.string().min(1) }))
      .handler(({ input, context }) => context.providers.startOAuth(input.providerId)),
    getOAuthStatus: authed
      .input(z.object({ loginId: z.string().min(1) }))
      .handler(({ input, context }) => {
        const status = context.providers.getOAuthStatus(input.loginId);
        if (!status) {
          throw new AppError("NOT_FOUND", "OAuth login session not found");
        }
        return status;
      }),
    submitOAuthInput: authed
      .input(z.object({ loginId: z.string().min(1), value: z.string() }))
      .handler(({ input, context }) => ({
        ok: context.providers.submitOAuthInput(input.loginId, input.value),
      })),
    cancelOAuth: authed
      .input(z.object({ loginId: z.string().min(1) }))
      .handler(({ input, context }) => ({
        ok: context.providers.cancelOAuth(input.loginId),
      })),
  },
};

export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
export type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ApprovalRecord,
  AttachmentRef,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  ModelInfo,
  OAuthLoginState,
  OAuthPromptView,
  ProviderInfo,
  SelectModelInput,
  SendDispatch,
  SendInput,
  SendResult,
  SessionStatus,
  SetApiKeyInput,
  ThinkingLevel,
  ToolCallView,
  UiActionMeta,
  UiActionPayload,
} from "./types.js";
