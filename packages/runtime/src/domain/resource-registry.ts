import { AppError } from "../errors.js";
import { createOperationRegistry, type OperationRegistry } from "./operations.js";
import { describeResource, parseResource } from "./resource-contract.js";
import { ResourceProvider, type Shape } from "./resource-provider.js";
export interface ResourceRegistration extends ReturnType<typeof parseResource> {
  owner: string;
  list: ReturnType<OperationRegistry["get"]>;
  get: ReturnType<OperationRegistry["get"]>;
  privateOperations: OperationRegistry;
  dynamic?: {
    provider: ResourceProvider;
    stamp: string;
    identity: string;
    compatible(
      live: Shape,
      keys: readonly string[],
      write: boolean,
      share?: readonly string[],
    ): boolean;
    verify(
      actor: import("./auth.js").Principal,
      keys?: readonly string[],
      write?: boolean,
      share?: readonly string[],
    ): Promise<void>;
  };
}

export class ResourceRegistry {
  readonly providers = new Set<ResourceProvider>();
  readonly #lists = new Map<string, ResourceRegistration>();
  constructor(readonly operations: OperationRegistry) {}
  hasModelProviders() {
    return [...this.providers].some((p) => !!p.def.modelFields);
  }
  get(id: string) {
    return this.#lists.get(id);
  }
  hasPrivateOperation(id: string) {
    return (
      [...this.providers].some((p) => p.operations.get(id)) ||
      [...this.#lists.values()].some((r) => r.action?.operation.operationId === id)
    );
  }
  register(
    owner: string,
    declarations: readonly unknown[],
    hasUiAction: (id: string) => boolean,
    providers: readonly unknown[] = [],
  ) {
    const keys = new Set<string>();
    const reserved = new Set([...this.#lists.values()].map((r) => r.action?.operation.operationId));
    for (const raw of providers) {
      const p = new ResourceProvider(owner, raw);
      if (keys.has(p.def.key)) throw new AppError("CONFLICT", "Duplicate provider");
      keys.add(p.def.key);
      for (const { operationId: id } of p.operations.list()) {
        if (this.operations.get(id) || this.hasPrivateOperation(id) || hasUiAction(id))
          throw new AppError("CONFLICT", "Provider operations must be private");
        reserved.add(id);
      }
      this.providers.add(p);
    }
    for (const raw of declarations) {
      const { spec, action } = parseResource(owner, raw);
      const { list, get } = spec.queries;
      if (keys.has(spec.key) || this.#lists.has(list.operationId))
        throw new AppError("CONFLICT", "Duplicate resource key or query");
      keys.add(spec.key);
      for (const query of [list, get]) {
        if (
          query &&
          (this.operations.ownerOf(query.operationId) !== owner ||
            this.operations.computeEffectiveRiskLevel(query.operationId) !== "read")
        )
          throw new AppError(
            "BAD_REQUEST",
            `${owner}/${spec.key}: query must be an owned read operation`,
          );
      }
      const privateOperations = createOperationRegistry();
      if (action) {
        const op = action.operation;
        if (
          this.operations.get(op.operationId) ||
          reserved.has(op.operationId) ||
          this.hasPrivateOperation(op.operationId) ||
          hasUiAction(op.operationId)
        )
          throw new AppError("CONFLICT", "Resource operation must be private");
        reserved.add(op.operationId);
        privateOperations.register(op, { ownerId: owner });
      }
      this.#lists.set(list.operationId, {
        spec,
        action,
        owner,
        privateOperations,
        list: this.operations.get(list.operationId),
        get: get && this.operations.get(get.operationId),
      });
    }
    for (const { spec, owner: registeredOwner } of this.#lists.values()) {
      if (
        registeredOwner === owner &&
        Object.values(spec.fields).some((f) => f.type === "reference" && !keys.has(f.resourceKey))
      )
        throw new AppError("BAD_REQUEST", `${owner}/${spec.key}: unknown relation`);
    }
  }
  unregister(owner: string) {
    for (const p of this.providers) if (p.owner === owner) this.providers.delete(p);
    for (const [key, r] of this.#lists) if (r.owner === owner) this.#lists.delete(key);
  }
  current(r: ResourceRegistration) {
    if (r.dynamic) return this.providers.has(r.dynamic.provider);
    const { list, get } = r.spec.queries;
    return (
      this.#lists.get(list.operationId) === r &&
      [list, get].every(
        (q, i) =>
          !q ||
          (this.operations.get(q.operationId) === (i ? r.get : r.list) &&
            this.operations.ownerOf(q.operationId) === r.owner &&
            this.operations.computeEffectiveRiskLevel(q.operationId) === "read"),
      )
    );
  }
  list() {
    return [...this.#lists.values()]
      .filter((r) => this.current(r))
      .map((r) => ({
        ...describeResource(r.owner, r.spec, r.action),
        operationId: r.spec.queries.list.operationId,
      }));
  }
  has(id: string) {
    return this.#lists.has(id);
  }
}
