import type { RunTarget } from "./index.js";

type CanonicalUri = `${string}:${string}:${string}/${string}`;
type RiskLevel = "read" | "draft_write" | "prod_write" | "destructive";
type StepOutcome = "confirmed" | "rejected" | "unknown";
interface DiffEntry {
  targetUri: CanonicalUri;
  field: string;
  before: unknown;
  after: unknown;
}
interface InputSchema<T> {
  safeParse(
    input: unknown,
  ): { success: true; data: T } | { success: false; error: { message: string } };
}
interface Actor {
  kind: "user" | "scheduler";
  actorId: string;
  scopes: string[];
}
export interface OperationPreview {
  targetUris: CanonicalUri[];
  preimageHash: string;
  diffs: DiffEntry[];
  affectedRows: number;
  effectiveRiskLevel: RiskLevel;
  canonicalArgsHash: string;
}

export interface StepExecutionResult<TData = unknown> {
  outcome: StepOutcome;
  data?: TData;
  details?: Record<string, unknown>;
  recoveryHint?: string;
  errorMessage?: string;
}

export interface OperationCallContext<Principal = Actor> {
  principal: Principal;
  scope: string;
  signal?: AbortSignal;
}

export interface OperationDefinition<TInput = unknown, TOutput = unknown, Principal = Actor> {
  operationId: string;
  description: string;
  system: string;
  declaredRiskLevel: RiskLevel;
  hasWrites: boolean;
  referencedOperationIds?: string[];
  parameterSchema?: Record<string, unknown>;
  inputSchema: InputSchema<TInput>;
  preview(
    input: TInput,
    ctx: OperationCallContext<Principal>,
  ): Promise<Omit<OperationPreview, "effectiveRiskLevel" | "canonicalArgsHash">>;
  execute(
    input: TInput,
    ctx: OperationCallContext<Principal>,
  ): Promise<StepExecutionResult<TOutput>>;
  verify?(targetUri: CanonicalUri, ctx: OperationCallContext<Principal>): Promise<StepOutcome>;
}

interface ConnectorDescriptor {
  system: string;
  credentialMode: "server_secret" | "local_keyring" | "delegated_user";
  supportedScopes: string[];
  maxConcurrency: number;
  rateLimitPerMinute: number;
  requestTimeoutMs: number;
}
interface UiActionHandlerDef<TParams, User> {
  actionType: string;
  paramsSchema: InputSchema<TParams>;
  execute(input: {
    params: TParams;
    actor: User;
    sessionId: string;
    actionId: string;
  }): Promise<unknown>;
}
interface ComponentSpec {
  name: string;
  description: string;
  group?: string;
  example?: string;
  args: Array<{ name: string; type: string; required?: boolean; description?: string }>;
}
export interface RuntimePluginDeclarationBuilder<Principal = Actor, User = Actor> {
  /** Writable state directory outside the checksum-verified plugin directory, when provided by host. */
  readonly stateDir?: string;
  operation<TInput, TOutput>(def: OperationDefinition<TInput, TOutput, Principal>): void;
  connector(descriptor: ConnectorDescriptor): void;
  uiAction<TParams>(def: UiActionHandlerDef<TParams, User>): void;
  openuiComponent?(spec: ComponentSpec): void;
  runsOf(target: RunTarget): void;
  onDispose(fn: () => void): void;
}

export interface RuntimePluginFacet<Principal = Actor, User = Actor> {
  name: string;
  version: string;
  declare(builder: RuntimePluginDeclarationBuilder<Principal, User>): void;
}
