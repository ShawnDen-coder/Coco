import { timingSafeEqual } from "node:crypto";
import { eventIterator, ORPCError, os, type RouterClient } from "@orpc/server";
import { z } from "zod";
import type { CocoBridge } from "../bridge.js";
import {
  ActionInputSchema,
  CocoEventSchema,
  SelectModelInputSchema,
  SendInputSchema,
} from "./types.js";

export interface RpcContext {
  authenticated: boolean;
  accessToken: string;
  bridge: CocoBridge;
  setAuthCookie: (token: string) => void;
  clearAuthCookie: () => void;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

const base = os.$context<RpcContext>();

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
    })),
    login: base.input(z.object({ token: z.string().min(1) })).handler(({ input, context }) => {
      if (!safeEqual(input.token, context.accessToken)) {
        throw new ORPCError("UNAUTHORIZED", { message: "Invalid access token" });
      }
      context.setAuthCookie(context.accessToken);
      return { authenticated: true };
    }),
    logout: base.handler(({ context }) => {
      context.clearAuthCookie();
      return { authenticated: false };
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
};

export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
export type {
  ActionInput,
  ActiveModel,
  ApprovalRecord,
  AttachmentRef,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  ModelInfo,
  SelectModelInput,
  SendInput,
  SessionStatus,
  ThinkingLevel,
  ToolCallView,
  UiActionMeta,
} from "./types.js";
