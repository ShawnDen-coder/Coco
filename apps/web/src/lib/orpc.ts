import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { AppRouterClient } from "../../../server/src/rpc/router";

const link = new RPCLink({
  url: `${window.location.origin}/api/rpc`,
  fetch: (url, init) =>
    globalThis.fetch(url, {
      ...init,
      credentials: "include",
    }),
});

export const orpc: AppRouterClient = createORPCClient(link);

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
  SendDispatch,
  SendResult,
  SessionStatus,
  ToolCallView,
  UiActionPayload,
} from "../../../server/src/rpc/router";
