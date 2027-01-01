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

export interface RuntimePluginDeclarationBuilder<Principal = Actor, User = Actor> {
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
