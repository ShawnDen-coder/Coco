import { randomUUID } from "node:crypto";
import type { ResourceBinding, ResourceSource } from "@coco/plugin-sdk/runtime";
import { AppError } from "../errors.js";
import type { Principal, UserPrincipal } from "./auth.js";
import { computeCanonicalArgsHash, sha256Hex } from "./canonical.js";
import type { DataSnapshotRecord, DataSnapshotStore } from "./data-snapshots.js";
import { formatCanonicalUri } from "./entity.js";
import {
  createOperationRegistry,
  type OperationCallContext,
  type OperationRegistry,
} from "./operations.js";
import { describeResource, parseResource, project, type Values } from "./resource-contract.js";

export interface Access {
  sessionId: string;
  actor: UserPrincipal;
}
export interface ResourceRegistration extends ReturnType<typeof parseResource> {
  owner: string;
  list: ReturnType<OperationRegistry["get"]>;
  get: ReturnType<OperationRegistry["get"]>;
  privateOperations: OperationRegistry;
}
interface Origin {
  resource: ResourceRegistration;
  source?: ResourceSource;
  sessionId: string;
  readerId: string;
  toolCallId?: string;
  expiresAt: number;
  rowsKey?: string;
  hashes: string[];
  duplicates: Set<string>;
}
export interface ResourceRow {
  rowRef: string;
  invalidationUri: string;
  target: ResourceBinding;
  uri: ReturnType<typeof formatCanonicalUri>;
  base: Values;
}
export interface Page extends Access {
  pageRef: string;
  dataRef: string;
  origin: Origin;
  rows: Map<string, ResourceRow>;
}
export const unavailable = () => new AppError("NOT_FOUND", "Resource unavailable or expired");
export const changed = () => new AppError("CONFLICT", "SOURCE_CHANGED");
export const isRecord = (v: unknown): v is Values =>
  !!v && typeof v === "object" && !Array.isArray(v);
function select(value: unknown, key?: string) {
  return !key ? value : isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

function sourceOf(
  resource: ResourceRegistration,
  principal: Principal,
  operationId: string,
  args: unknown,
) {
  const source = resource.spec.binding?.source({ principal, operationId, args });
  if (!source) return undefined;
  const { connectionRef, connectionRevision, scope } = source;
  if (
    typeof connectionRef !== "string" ||
    !connectionRef ||
    connectionRef.length > 256 ||
    !Number.isSafeInteger(connectionRevision) ||
    connectionRevision < 0 ||
    typeof scope !== "string" ||
    !scope ||
    scope.length > 128
  )
    throw unavailable();
  return { connectionRef, connectionRevision, scope };
}

function sameSource(a: ResourceSource, b: ResourceSource | undefined) {
  return (
    a.connectionRef === b?.connectionRef &&
    a.connectionRevision === b.connectionRevision &&
    a.scope === b.scope
  );
}

export class ResourceCatalog {
  private readonly lists = new Map<string, ResourceRegistration>();
  private readonly origins = new Map<string, Origin>();
  private readonly pages = new Map<string, Page>();
  readonly pinned = new Set<string>();
  constructor(
    readonly operations: OperationRegistry,
    private readonly snapshots: DataSnapshotStore,
    readonly now = Date.now,
  ) {}

  hasPrivateOperation(id: string) {
    return [...this.lists.values()].some((r) => r.action?.operation.operationId === id);
  }
  register(owner: string, declarations: readonly unknown[], hasUiAction: (id: string) => boolean) {
    const keys = new Set<string>();
    const reserved = new Set([...this.lists.values()].map((r) => r.action?.operation.operationId));
    for (const raw of declarations) {
      const { spec, action } = parseResource(owner, raw);
      const { list, get } = spec.queries;
      if (keys.has(spec.key) || this.lists.has(list.operationId))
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
          hasUiAction(op.operationId)
        )
          throw new AppError("CONFLICT", "Resource operation must be private");
        reserved.add(op.operationId);
        privateOperations.register(op, { ownerId: owner });
      }
      this.lists.set(list.operationId, {
        spec,
        action,
        owner,
        privateOperations,
        list: this.operations.get(list.operationId),
        get: get && this.operations.get(get.operationId),
      });
    }
    for (const { spec, owner: registeredOwner } of this.lists.values()) {
      if (
        registeredOwner === owner &&
        Object.values(spec.fields).some((f) => f.type === "reference" && !keys.has(f.resourceKey))
      )
        throw new AppError("BAD_REQUEST", `${owner}/${spec.key}: unknown relation`);
    }
  }
  unregister(owner: string) {
    for (const [key, r] of this.lists) if (r.owner === owner) this.lists.delete(key);
    this.sweep();
  }
  sweep(sessionId?: string) {
    for (const [ref, o] of this.origins)
      if (o.sessionId === sessionId || o.expiresAt <= this.now() || !this.current(o.resource))
        this.origins.delete(ref);
    for (const [ref, p] of this.pages) if (!this.origins.has(p.dataRef)) this.pages.delete(ref);
  }
  current(r: ResourceRegistration) {
    const { list, get } = r.spec.queries;
    return (
      this.lists.get(list.operationId) === r &&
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
    return [...this.lists.values()]
      .filter((r) => this.current(r))
      .map((r) => ({
        ...describeResource(r.owner, r.spec, r.action),
        operationId: r.spec.queries.list.operationId,
      }));
  }
  has(id: string) {
    return this.lists.has(id);
  }

  /** Capture before awaiting plugin code. Only the actual snapshot writer can attach the result. */
  async executeList(id: string, input: unknown, ctx: OperationCallContext) {
    const resource = this.lists.get(id);
    if (!resource || !this.current(resource)) throw unavailable();
    const prepared = this.operations.prepare(id, input, ctx);
    const source = sourceOf(resource, ctx.principal, id, prepared.args);
    const result = { ...(await prepared.execute()) };
    if (
      !this.current(resource) ||
      ctx.signal?.aborted ||
      (source && !sameSource(source, sourceOf(resource, ctx.principal, id, prepared.args)))
    )
      throw unavailable();
    const { binding, queries } = resource.spec;
    // Host binding and snapshot writer must observe the same JSON values, not live plugin objects.
    if (result.data !== undefined) {
      // JSON would silently turn NaN/Infinity into an explicit null.
      const json = JSON.stringify(result.data, (_key, value) => {
        if (typeof value === "number" && !Number.isFinite(value)) throw unavailable();
        return value;
      });
      result.data = JSON.parse(json);
    }
    const rows = select(result.data, queries.list.rowsKey);
    const attach = (snap: DataSnapshotRecord, data: unknown) => {
      if (
        result.outcome !== "confirmed" ||
        !snap.sessionId ||
        !this.current(resource) ||
        !Array.isArray(rows) ||
        rows.length > 10000 ||
        !rows.every(isRecord) ||
        (data !== rows && data !== result.data)
      )
        return;
      this.sweep();
      if (this.origins.size >= 128) {
        const active = new Set([...this.pages.values()].map((page) => page.dataRef));
        const evict = [...this.origins.keys()].find(
          (ref) => !active.has(ref) && !this.pinned.has(ref),
        );
        if (!evict) return;
        this.origins.delete(evict);
      }
      const ids = new Set<string>(),
        duplicates = new Set<string>();
      const hashes = rows.map((row) => {
        const id = binding && select(row, binding.idField);
        if (typeof id === "string") {
          if (ids.has(id)) duplicates.add(id);
          ids.add(id);
        }
        return sha256Hex(JSON.stringify(row));
      });
      this.origins.set(snap.dataRef, {
        resource,
        source,
        sessionId: snap.sessionId,
        readerId: ctx.principal.actorId,
        toolCallId: snap.toolCallId ?? undefined,
        expiresAt: Date.parse(snap.expiresAt),
        hashes,
        duplicates,
        rowsKey: data === rows ? undefined : queries.list.rowsKey,
      });
    };
    return { result, attach };
  }

  async query(access: Access, operationId: string, input: unknown) {
    const { result, attach } = await this.executeList(operationId, input, {
      principal: access.actor,
      scope: "resource",
    });
    if (result.outcome !== "confirmed" || result.data === undefined) throw unavailable();
    const snap = this.snapshots.put({ sessionId: access.sessionId, data: result.data });
    attach(snap, result.data);
    if (!this.origins.has(snap.dataRef))
      throw new AppError("CONFLICT", "Unable to attach resource snapshot");
    return { dataRef: snap.dataRef };
  }
  assertSource(page: Page, row: ResourceRow, id: string, args: unknown) {
    const { resource } = page.origin;
    if (!this.valid(page) || !sameSource(row.target, sourceOf(resource, page.actor, id, args)))
      throw unavailable();
  }
  valid(page: Page) {
    return (
      this.origins.get(page.dataRef) === page.origin &&
      page.origin.expiresAt > this.now() &&
      this.current(page.origin.resource)
    );
  }
  private prepareDetail(page: Page, row: ResourceRow) {
    const get = page.origin.resource.spec.queries.get;
    if (!get || !this.valid(page)) throw unavailable();
    const op = this.operations.prepare(
      get.operationId,
      get.prepareInput(Object.freeze({ ...row.target })),
      {
        principal: page.actor,
        scope: row.target.scope,
      },
    );
    this.assertSource(page, row, get.operationId, op.args);
    return { op, get };
  }
  check(page: Page, row: ResourceRow) {
    this.prepareDetail(page, row);
  }
  async detail(page: Page, row: ResourceRow) {
    const { op, get } = this.prepareDetail(page, row);
    const result = await op.execute();
    this.assertSource(page, row, get.operationId, op.args);
    const raw = select(result.data, get.recordKey);
    const { spec } = page.origin.resource;
    if (
      result.outcome !== "confirmed" ||
      !spec.binding ||
      !isRecord(raw) ||
      select(raw, spec.binding.idField) !== row.target.entityId
    )
      throw unavailable();
    const values = project(spec, raw);
    if (!values[spec.titleField]) throw unavailable();
    return values;
  }
  readPage(access: Access, dataRef: string, offset: number, limit: number, viewId: string) {
    this.sweep();
    const key = JSON.stringify([access.sessionId, access.actor.actorId, viewId]);
    this.pages.delete(key);
    const origin = this.origins.get(dataRef);
    if (
      !origin ||
      origin.sessionId !== access.sessionId ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 20
    )
      throw unavailable();
    const { resource, source, rowsKey } = origin;
    if (origin.readerId !== access.actor.actorId && origin.readerId !== "coco-agent")
      throw unavailable();
    const { spec, action } = resource;
    const snap = this.snapshots.readPage(dataRef, {
      offset,
      limit,
      assertSessionAccess: (id) => {
        if (id !== access.sessionId) throw unavailable();
      },
    });
    const raw = select(snap.data, rowsKey);
    if (!Array.isArray(raw)) throw unavailable();
    const records = rowsKey ? raw.slice(offset, offset + limit) : raw;
    const page: Page = { ...access, dataRef, origin, pageRef: randomUUID(), rows: new Map() };
    const rows = records.map((record, index) => {
      if (!isRecord(record) || origin.hashes[offset + index] !== sha256Hex(JSON.stringify(record)))
        throw unavailable();
      const values = project(spec, record);
      const { binding } = spec;
      if (!binding || !source) return { values };
      const entityId = select(record, binding.idField);
      if (
        typeof entityId !== "string" ||
        entityId.length > 128 ||
        origin.duplicates.has(entityId) ||
        !values[spec.titleField] ||
        action?.dependsOn.some((k) => !Object.hasOwn(values, k))
      )
        return { values };
      let uri: ResourceRow["uri"];
      try {
        uri = formatCanonicalUri({ ...binding, scope: source.scope, entityId });
      } catch {
        return { values };
      }
      const row = {
        rowRef: randomUUID(),
        invalidationUri: `coco:resource:record/${computeCanonicalArgsHash([access.sessionId, resource.owner, source.connectionRef, uri])}`,
        uri,
        base: values,
        target: Object.freeze({ ...source, entityId }),
      };
      this.check(page, row);
      page.rows.set(row.rowRef, row);
      return { values, rowRef: row.rowRef, invalidationUri: row.invalidationUri };
    });
    if (this.pages.size >= 128) throw new AppError("TOO_MANY_REQUESTS", "Too many resource pages");
    if (page.rows.size) this.pages.set(key, page);
    return {
      dataRef,
      offset,
      limit,
      totalRows: origin.hashes.length,
      hasMore: offset + rows.length < origin.hashes.length,
      pageRef: page.rows.size ? page.pageRef : undefined,
      resource: describeResource(resource.owner, spec, action),
      rows: structuredClone(rows),
    };
  }
  open(access: Access, dataRef: string, pageRef: string) {
    const page = [...this.pages.values()].find((p) => p.pageRef === pageRef);
    if (
      !page ||
      page.sessionId !== access.sessionId ||
      page.actor.actorId !== access.actor.actorId ||
      page.dataRef !== dataRef ||
      !this.valid(page)
    )
      throw unavailable();
    for (const row of page.rows.values()) this.check(page, row);
    return { ...page, actor: access.actor, rows: structuredClone(page.rows) };
  }
}
