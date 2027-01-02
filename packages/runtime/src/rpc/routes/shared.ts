import { ORPCError, os } from "@orpc/server";
import type { CocoBridge } from "../../bridge.js";
import type { PersistentApprovalStore, StandingGrantStore } from "../../domain/approvals.js";
import type { AuditLogger } from "../../domain/audit.js";
import { hasRole, type UserPrincipal } from "../../domain/auth.js";
import type { ChangeSetEngine } from "../../domain/changesets.js";
import type { ConnectorRegistry } from "../../domain/connector-registry.js";
import type { DataSnapshotStore } from "../../domain/data-snapshots.js";
import type { DatasetStore } from "../../domain/datasets.js";
import type { ExtensionRegistry } from "../../domain/extensions.js";
import type { FindingStore } from "../../domain/findings.js";
import type { UserMcpHooksConfigStore } from "../../domain/mcp-config-store.js";
import type { McpHost } from "../../domain/mcp-host.js";
import type { McpPolicyStore } from "../../domain/mcp-policy.js";
import type { OperationRegistry } from "../../domain/operations.js";
import type { PluginDiscoveryIssue } from "../../domain/plugin-discovery.js";
import type { PluginHooksRegistry } from "../../domain/plugin-hooks.js";
import type { PluginHost } from "../../domain/plugin-loader.js";
import type { PluginManager } from "../../domain/plugin-manager.js";
import type { Scheduler } from "../../domain/scheduler.js";
import type { DomainDb } from "../../domain/storage/db.js";
import type { UiActionRegistry } from "../../domain/ui-actions.js";
import { AppError } from "../../errors.js";
import type { ProviderController } from "../../providers.js";
import type { Role } from "../../types/primitives.js";
import type { WorkspaceFolderStore } from "../../workspace-folders.js";

export interface RpcContext {
  principal: UserPrincipal;
  inboxDir: string;
  dataDir?: string;
  secretsDir?: string;
  pluginStateRootDir?: string;
  domainDb?: DomainDb;
  folders?: WorkspaceFolderStore;
  consumePluginSelection?: (dir: string) => boolean;
  consumeExportSelection?: (dir: string) => boolean;
  audit?: AuditLogger;
  connectors?: ConnectorRegistry;
  datasets?: DatasetStore;
  scheduler?: Scheduler;
  approvals?: PersistentApprovalStore;
  grants?: StandingGrantStore;
  changesets?: ChangeSetEngine;
  findings?: FindingStore;
  extensions?: ExtensionRegistry;
  pluginHost?: PluginHost;
  pluginManager?: PluginManager;
  pluginIssues?: PluginDiscoveryIssue[];
  mcpHost?: McpHost;
  mcpPolicy?: McpPolicyStore;
  mcpUserConfig?: UserMcpHooksConfigStore;
  pluginHooks?: PluginHooksRegistry;
  operations?: OperationRegistry;
  dataSnapshots?: DataSnapshotStore;
  resources?: import("../../domain/resources.js").ResourceRuntime;
  uiActions?: UiActionRegistry;
  bridge: CocoBridge;
  providers: ProviderController;
}

const APP_ERROR_TO_ORPC = {
  BAD_REQUEST: "BAD_REQUEST",
  UNAUTHORIZED: "UNAUTHORIZED",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  TOO_MANY_REQUESTS: "TOO_MANY_REQUESTS",
  INTERNAL: "INTERNAL_SERVER_ERROR",
} as const;

export const base = os.$context<RpcContext>().use(async ({ next }) => {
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

function requireRole(role: Role) {
  return base.use(({ context, next }) => {
    if (!hasRole(context.principal, role)) {
      throw new ORPCError("FORBIDDEN", { message: `Role "${role}" is required` });
    }
    return next({ context });
  });
}

export const operator = requireRole("operator");
export const approver = requireRole("approver");
export const admin = requireRole("admin");

export function requireDep<T>(dep: T | undefined, label: string): T {
  if (!dep) {
    throw new AppError("NOT_FOUND", `${label} unavailable`);
  }
  return dep;
}
