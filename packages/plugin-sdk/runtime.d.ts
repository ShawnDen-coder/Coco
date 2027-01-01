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
  /** Which results this widget can present. [] means no tool recommendations. */
  operations?: string[];
  name: string;
  description: string;
  group?: string;
  example?: string;
  args: Array<{ name: string; type: string; required?: boolean; description?: string }>;
}
export type ResourceField = { label: string; nullable?: boolean } & (
  | { type: "text" | "date" | "number" | "boolean" }
  | { type: "enum"; options: readonly { value: string; label: string }[] }
  | { type: "duration"; minutesPerWorkday?: number }
  | { type: "person"; multiple?: boolean }
  | { type: "reference"; resourceKey: string; multiple?: boolean }
);

export interface ResourceSource {
  connectionRef: string;
  connectionRevision: number;
  scope: string;
}

export type ResourceBinding = Readonly<ResourceSource & { entityId: string }>;
type Fields = Record<string, ResourceField>;
type FieldKey<F> = keyof F & string;
type KeysOfType<F, T> = { [K in FieldKey<F>]: F[K] extends { type: T } ? K : never }[FieldKey<F>];
type EditableKey<F> = KeysOfType<F, "date" | "text" | "enum" | "number" | "boolean" | "duration">;
type FieldValue<F> =
  | (F extends { type: "number" | "duration" }
      ? number
      : F extends { type: "boolean" }
        ? boolean
        : string)
  | (F extends { nullable: true } ? null : never);
type ResourceList = { operationId: string; rowsKey?: string };
type ResourceDetail = {
  operationId: string;
  recordKey?: string;
  prepareInput(target: ResourceBinding): unknown;
};

export type ResourceDefinition<F extends Fields, K extends EditableKey<F>, A, Principal = Actor> = {
  version: 1;
  key: string;
  label: string;
  fields: F;
  titleField: KeysOfType<NoInfer<F>, "text">;
  views?: { table?: readonly FieldKey<NoInfer<F>>[]; detail?: readonly FieldKey<NoInfer<F>>[] };
} & (
  | {
      queries: { list: ResourceList; get?: never };
      binding?: never;
      actions?: never;
      proposalFields?: never;
    }
  | {
      queries: { list: ResourceList; get: ResourceDetail };
      binding: {
        system: string;
        entityType: string;
        idField: string;
        /** Resolve the actual authorized connection, never a client-supplied scope or credentials. */
        source(context: {
          principal: Principal;
          operationId: string;
          args: unknown;
        }): ResourceSource | null;
      };
      actions?: Record<
        string,
        {
          label: string;
          /** Private write: never register this definition via builder.operation. */
          operation: OperationDefinition<A, unknown, Principal>;
          inputs: readonly [K, ...K[]];
          dependsOn?: readonly FieldKey<NoInfer<F>>[];
          validate?(values: Readonly<Record<string, unknown>>): boolean;
          prepareInput(
            target: ResourceBinding,
            input: Readonly<{ [P in NoInfer<K>]: FieldValue<F[P]> }>,
          ): NoInfer<A>;
        }
      >;
      proposalFields?: readonly FieldKey<NoInfer<F>>[];
    }
);

/** An identity changes on replacement or a semantic change, not on translation.
 * Return only entities and fields readable by the actual caller. Omit unknown permissions. */
export interface ResourceTypeInfo {
  key: string;
  label: string;
  identity: string;
}
export interface ResourceSchema {
  entity: ResourceTypeInfo;
  titleField: string;
  fields: Record<
    string,
    { identity: string; field: ResourceField; writable?: boolean; shareable?: boolean }
  >;
}
export interface ResourceRecord {
  type: string;
  scope: string;
  id: string;
  values: Record<string, unknown>;
}
export type ResourceRead = { source: Readonly<ResourceSource> } & (
  | { kind: "discover" }
  | { kind: "describe"; entity: string }
  | { kind: "list"; entity: string; fields: string[]; offset: number; limit: number }
  | { kind: "get"; entity: string; fields: string[]; id: string }
);
export type ResourceReadResult =
  | { entities: ResourceTypeInfo[]; complete: true }
  | { schema: ResourceSchema; complete: true }
  | { rows: ResourceRecord[]; hasMore: boolean | null }
  | { row: ResourceRecord };
export interface ResourceProvider<Principal = Actor, A = unknown> {
  version: 1;
  key: string;
  system: string;
  /** Active authorized scope. Return null when disconnected. Never return credentials. */
  source(principal: Principal): ResourceSource | null;
  /** Private read operation. Metadata results must be complete; paginate upstream in the adapter. */
  read: OperationDefinition<ResourceRead, ResourceReadResult, Principal>;
  /** Static ceiling for discovery and projection to the model, by entity API name. */
  modelFields?: Record<string, readonly string[]>;
  /** One explicit action for one entity. The adapter also enforces remote constraints. */
  action?: {
    /** Return true only for a reviewed mapping, with stable field identities and compatible semantics. */
    accepts(schema: Readonly<ResourceSchema>): boolean;
    entity: string;
    key: string;
    label: string;
    inputs: readonly string[];
    dependsOn?: readonly string[];
    proposalFields?: readonly string[];
    operation: OperationDefinition<A, unknown, Principal>;
    prepareInput(target: ResourceBinding, input: Readonly<Record<string, unknown>>): NoInfer<A>;
    validate?(values: Readonly<Record<string, unknown>>): boolean;
  };
}
/** One local connection per installed plugin. Only put non-sensitive values in settings. */
export interface PluginConnectionStore {
  has(): boolean;
  load(): Promise<{ settings: Record<string, string>; secret: string } | undefined>;
  save(settings: Record<string, string>, secret: string, signal?: AbortSignal): Promise<void>;
  clear(): void;
}

export interface RuntimePluginDeclarationBuilder<Principal = Actor, User = Actor> {
  /** Desktop only. Never return the secret in tool results, errors or renderer responses. */
  readonly connection?: PluginConnectionStore;
  resourceProvider?<A>(provider: ResourceProvider<Principal, A>): void;
  /** Writable state directory outside the checksum-verified plugin directory, when provided by host. */
  readonly stateDir?: string;
  operation<TInput, TOutput>(def: OperationDefinition<TInput, TOutput, Principal>): void;
  resource?<const F extends Fields, const K extends EditableKey<F>, A>(
    definition: ResourceDefinition<F, K, A, Principal>,
  ): void;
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
