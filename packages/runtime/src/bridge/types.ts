import type { PluginDiscovery } from "@coco/plugin-sdk";
import type { AgentSession, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import type { ApprovalController } from "../approval.js";
import type { PersistentApprovalStore, StandingGrantStore } from "../domain/approvals.js";
import type { AuditLogger } from "../domain/audit.js";
import type { ChangeSetEngine } from "../domain/changesets.js";
import type { ContextReceiptStore } from "../domain/context-receipts.js";
import type { DataSnapshotStore } from "../domain/data-snapshots.js";
import type { ExtensionRegistry } from "../domain/extensions.js";
import type { McpHost } from "../domain/mcp-host.js";
import type { McpPolicyStore } from "../domain/mcp-policy.js";
import type { OperationRegistry } from "../domain/operations.js";
import type { HeadlessUiBridge } from "../domain/pi-ui-bridge.js";
import type { PluginHooksRegistry } from "../domain/plugin-hooks.js";
import type { PluginHost } from "../domain/plugin-loader.js";
import type { Scheduler } from "../domain/scheduler.js";
import type { DomainDb } from "../domain/storage/db.js";
import type {
  ActiveModel,
  ApprovalRecord,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  QueuedMessage,
  SendResult,
  SessionStatus,
  ToolCallView,
  TurnAttention,
  TurnDebugContext,
  TurnFailure,
} from "../rpc/types.js";

export type RawEventPayload = {
  [K in CocoEvent["type"]]: Omit<Extract<CocoEvent, { type: K }>, "seq" | "ts">;
}[CocoEvent["type"]];

export interface TrackedQueuedMessage extends QueuedMessage {
  promptText: string;
  hookContexts?: string[];
}

export interface SessionSlot {
  sessionId: string;
  cwd: string;
  session: AgentSession;
  selection: ActiveModel | null;
  sessionManager: SessionManager;
  approval: ApprovalController;
  uiBridge?: HeadlessUiBridge;
  pendingUiApprovals: Map<
    string,
    { record: ApprovalRecord; targetScope: string; canonicalArgsHash: string }
  >;
  unsubscribe: () => void;
  status: SessionStatus;
  activeTurnId: string;
  // The whole Pi run, including any queued user messages delivered before settlement.
  run?: { previousLeaf: string | null; users: ChatMessage[] };
  lastProviderStatus?: number;
  activeTurnText: string;
  activeTurnThinking: string;
  activeTools: Map<string, ToolCallView>;
  activeCapabilities: ClientCapabilities;
  lastDebugContext?: TurnDebugContext;
  promptContexts?: string[];
  queuedContexts?: string[];
  requestGeneration?: number;
  skillRevision?: number;
  inFlightReceiptIds: string[];
  seenRequests: Map<string, SendResult>;
  queuedMessages: TrackedQueuedMessage[];
  queueChain: Promise<void>;
  isMutatingQueue: boolean;
  startingSince?: string;
  startTimer?: NodeJS.Timeout;
  createdAt: string;
  updatedAt: string;
  lastAccessAt: number;
  customTitle?: string;
  firstMessage: string;
  titleRequest?: { model: ActiveModel; text: string };
  titleJob?: { provider: string; abort: AbortController };
  messageCount: number;
  lastError?: string;
  lastTurnFailure?: TurnFailure;
  activeTurnAttention?: TurnAttention;
  lastTurnAttention?: TurnAttention;
  diskPath?: string;
}

export interface CocoBridgeOptions {
  workspaceDir: string;
  profileInstructions?: string;
  agentDir: string;
  sessionsDir: string;
  inboxDir?: string;
  maxLoadedSlots?: number;
  modelRuntime: ModelRuntime;
  providers?: import("../providers.js").ProviderController;
  approvalTimeoutMs: number;
  startTimeoutMs?: number;
  domainDb?: DomainDb;
  dataSnapshots?: DataSnapshotStore;
  resources?: Pick<
    import("../domain/resources.js").ResourceRuntime,
    "catalog" | "registry" | "sweep"
  >;
  contextReceipts?: ContextReceiptStore;
  audit?: AuditLogger;
  approvals?: PersistentApprovalStore;
  grants?: StandingGrantStore;
  changesets?: ChangeSetEngine;
  scheduler?: Scheduler;
  ownerActorId?: string;
  extensions?: ExtensionRegistry;
  operations?: OperationRegistry;
  pluginHost?: PluginHost;
  pluginHints?: ReadonlyMap<string, PluginDiscovery>;
  skillOwner?: (filePath: string) => string | undefined;
  mcpHost?: McpHost;
  mcpPolicy?: McpPolicyStore;
  pluginHooks?: PluginHooksRegistry;
  additionalSkillPaths?: string[];
  getSkillRevision?: () => number;
}
