import type { AgentSession, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import type { ApprovalController } from "../approval.js";
import type { ContextReceiptStore } from "../domain/context-receipts.js";
import type { DataSnapshotStore } from "../domain/data-snapshots.js";
import type { ExtensionRegistry } from "../domain/extensions.js";
import type { OperationRegistry } from "../domain/operations.js";
import type { PluginHost } from "../domain/plugin-loader.js";
import type { DomainDb } from "../domain/storage/db.js";
import type {
  ClientCapabilities,
  CocoEvent,
  QueuedMessage,
  SendResult,
  SessionStatus,
  ToolCallView,
  TurnFailure,
} from "../rpc/types.js";

export type RawEventPayload = {
  [K in CocoEvent["type"]]: Omit<Extract<CocoEvent, { type: K }>, "seq" | "ts">;
}[CocoEvent["type"]];

export interface TrackedQueuedMessage extends QueuedMessage {
  promptText: string;
}

export interface SessionSlot {
  sessionId: string;
  session: AgentSession;
  sessionManager: SessionManager;
  approval: ApprovalController;
  unsubscribe: () => void;
  status: SessionStatus;
  activeTurnId: string;
  activeTurnText: string;
  activeTurnThinking: string;
  activeTools: Map<string, ToolCallView>;
  activeCapabilities: ClientCapabilities;
  inFlightReceiptIds: string[];
  seenRequests: Map<string, SendResult>;
  queuedMessages: TrackedQueuedMessage[];
  isMutatingQueue: boolean;
  startingSince?: string;
  startTimer?: NodeJS.Timeout;
  createdAt: string;
  updatedAt: string;
  customTitle?: string;
  firstMessage: string;
  messageCount: number;
  lastError?: string;
  lastTurnFailure?: TurnFailure;
  diskPath?: string;
}

export interface CocoBridgeOptions {
  workspaceDir: string;
  agentDir: string;
  sessionsDir: string;
  modelRuntime: ModelRuntime;
  approvalTimeoutMs: number;
  startTimeoutMs?: number;
  domainDb?: DomainDb;
  dataSnapshots?: DataSnapshotStore;
  contextReceipts?: ContextReceiptStore;
  extensions?: ExtensionRegistry;
  operations?: OperationRegistry;
  pluginHost?: PluginHost;
  additionalSkillPaths?: string[];
}
