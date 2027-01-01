import { randomUUID } from "node:crypto";
import type { ResourceBinding, ResourceSource } from "@coco/plugin-sdk/runtime";
import { AppError } from "../errors.js";
import type { Principal } from "./auth.js";
import { computeCanonicalArgsHash, sha256Hex } from "./canonical.js";
import type { DataSnapshotRecord, DataSnapshotStore } from "./data-snapshots.js";
import { formatCanonicalUri } from "./entity.js";
import type { OperationCallContext, OperationRegistry } from "./operations.js";
import { describeResource, project, type Values } from "./resource-contract.js";
import { recordSchema } from "./resource-provider.js";
import { type ResourceRegistration, ResourceRegistry } from "./resource-registry.js";
import { type Access, ResourceSchemas } from "./resource-schema.js";

export type { Access } from "./resource-schema.js";

interface Origin {
  resource: ResourceRegistration;
  // Dynamic rows never enter the unrestricted legacy dataRef store.
  records?: Values[];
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
export class MissingRecord extends AppError {
  constructor() {
    super("NOT_FOUND", "Resource record missing");
  }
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

export function sameSource(a: ResourceSource, b: ResourceSource | undefined) {
  return (
    a.connectionRef === b?.connectionRef &&
    a.connectionRevision === b.connectionRevision &&
    a.scope === b.scope
  );
}

export class ResourceCatalog {
  readonly registry: ResourceRegistry;
  readonly schemas: ResourceSchemas;
  private readonly origins = new Map<string, Origin>();
  private readonly loading = new Map<string, symbol>();
  private readonly pages = new Map<string, Page>();
  readonly pinned = new Set<string>();
  constructor(
    readonly operations: OperationRegistry,
    private readonly snapshots: DataSnapshotStore,
    readonly now = Date.now,
  ) {
    this.registry = new ResourceRegistry(operations);
    this.schemas = new ResourceSchemas(this.registry, now);
    this.schemas.onDirectory = ({ provider, actor, source }, identities) => {
      for (const [ref, o] of this.origins) {
        const { dynamic, spec } = o.resource;
        if (
          o.readerId === actor.actorId &&
          dynamic?.provider === provider &&
          sameSource(source, o.source) &&
          identities.get(spec.key) !== dynamic.identity
        )
          this.origins.delete(ref);
      }
    };
  }

  sweep(sessionId?: string) {
    this.schemas.sweep(sessionId);
    for (const [ref, o] of this.origins)
      if (
        o.sessionId === sessionId ||
        o.expiresAt <= this.now() ||
        !this.registry.current(o.resource)
      )
        this.origins.delete(ref);
    for (const [ref, p] of this.pages) if (!this.origins.has(p.dataRef)) this.pages.delete(ref);
  }
  private reserveOrigin() {
    this.sweep();
    if (this.origins.size >= 128) {
      const active = new Set([...this.pages.values()].map((page) => page.dataRef));
      const evict = [...this.origins.keys()].find(
        (ref) => !active.has(ref) && !this.pinned.has(ref),
      );
      if (!evict) return false;
      this.origins.delete(evict);
    }

    return true;
  }
  async querySchema(access: Access, ref: string, fields: string[], offset: number, limit: number) {
    const { resource, source, rows, preview, hasMore } = await this.schemas.query(
      access,
      ref,
      fields,
      offset,
      limit,
    );
    if (
      !this.registry.current(resource) ||
      !sameSource(source, resource.dynamic?.provider.source(access.actor)) ||
      Buffer.byteLength(JSON.stringify(rows)) > 1048576 ||
      !this.reserveOrigin()
    )
      throw unavailable();
    const dataRef = `resource:${randomUUID()}`;
    const ids = new Set<string>(),
      duplicates = new Set<string>();
    for (const row of rows) {
      const id = String(row.cocoRecordId);
      if (ids.has(id)) duplicates.add(id);
      ids.add(id);
    }
    this.origins.set(dataRef, {
      resource,
      source,
      sessionId: access.sessionId,
      readerId: access.actor.actorId,
      expiresAt: this.now() + 900000,
      records: structuredClone(rows),
      duplicates,
      hashes: rows.map((r) => sha256Hex(JSON.stringify(r))),
    });
    return { dataRef, preview, count: rows.length, sourceHasMore: hasMore };
  }
  private async authorize(access: Access, dataRef: string) {
    const o = this.origins.get(dataRef);
    if (!o?.resource.dynamic) return;
    if (
      o.sessionId !== access.sessionId ||
      o.expiresAt <= this.now() ||
      (o.readerId !== access.actor.actorId && o.readerId !== "coco-agent") ||
      !o.source ||
      !sameSource(o.source, o.resource.dynamic.provider.source(access.actor))
    )
      throw unavailable();
    await o.resource.dynamic.verify(access.actor);
  }
  has(id: string) {
    return this.registry.has(id);
  }
  /** Capture before awaiting plugin code. Only the actual snapshot writer can attach the result. */
  async executeList(id: string, input: unknown, ctx: OperationCallContext) {
    const resource = this.registry.get(id);
    if (!resource || !this.registry.current(resource)) throw unavailable();
    const prepared = this.operations.prepare(id, input, ctx);
    const source = sourceOf(resource, ctx.principal, id, prepared.args);
    const result = { ...(await prepared.execute()) };
    if (
      !this.registry.current(resource) ||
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
        !this.registry.current(resource) ||
        !Array.isArray(rows) ||
        rows.length > 10000 ||
        !rows.every(isRecord) ||
        (data !== rows && data !== result.data)
      )
        return;
      if (!this.reserveOrigin()) return;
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
      this.registry.current(page.origin.resource)
    );
  }
  private prepareDetail(page: Page, row: ResourceRow, fields?: readonly string[]) {
    const get = page.origin.resource.spec.queries.get;
    if (!get || !this.valid(page)) throw unavailable();
    const { resource } = page.origin;
    const input = get.prepareInput(Object.freeze({ ...row.target }));
    if (resource.dynamic && fields && isRecord(input)) input.fields = [...new Set(fields)];
    const op = (resource.dynamic ? resource.privateOperations : this.operations).prepare(
      get.operationId,
      input,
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
  async detail(page: Page, row: ResourceRow, fields?: readonly string[]) {
    const { op, get } = this.prepareDetail(page, row, fields);
    const result = await op.execute();
    this.assertSource(page, row, get.operationId, op.args);
    let raw = select(result.data, get.recordKey);
    const { spec, dynamic } = page.origin.resource;
    if (result.outcome === "confirmed" && (dynamic ? select(raw, "row") : raw) == null)
      throw new MissingRecord();
    if (dynamic) {
      const parsed = recordSchema.safeParse(select(raw, "row"));
      if (
        !parsed.success ||
        parsed.data.type !== spec.key ||
        parsed.data.scope !== row.target.scope ||
        parsed.data.id !== row.target.entityId
      )
        throw unavailable();
      raw = { ...parsed.data.values, cocoRecordId: parsed.data.id };
    }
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
  async readPage(access: Access, dataRef: string, offset: number, limit: number, viewId: string) {
    this.sweep();
    const key = JSON.stringify([access.sessionId, access.actor.actorId, viewId]);
    this.pages.delete(key);
    if (!this.loading.has(key) && this.loading.size >= 128) throw unavailable();
    const request = Symbol();
    this.loading.set(key, request);
    try {
      await this.authorize(access, dataRef);
      if (this.loading.get(key) !== request) throw unavailable();
    } finally {
      if (this.loading.get(key) === request) this.loading.delete(key);
    }
    this.sweep();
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
    const snap = origin.records
      ? { data: origin.records.slice(offset, offset + limit) }
      : this.snapshots.readPage(dataRef, {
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
  async open(access: Access, dataRef: string, pageRef: string) {
    await this.authorize(access, dataRef);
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
