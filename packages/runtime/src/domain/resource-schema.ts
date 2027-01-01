import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import type { ResourceSource } from "@coco/plugin-sdk/runtime";
import { z } from "zod";
import { AppError } from "../errors.js";
import type { Principal, UserPrincipal } from "./auth.js";
import { computeCanonicalArgsHash as digest } from "./canonical.js";

import { fieldRule, parseResource, project, proposalValues } from "./resource-contract.js";
import {
  changedSchema,
  entityInfo,
  type ResourceProvider,
  recordSchema,
  resourceSchema,
  type Shape,
  unavailableSchema,
} from "./resource-provider.js";
import type { ResourceRegistration, ResourceRegistry } from "./resource-registry.js";

export interface Access {
  sessionId: string;
  actor: UserPrincipal;
}

interface Context {
  provider: ResourceProvider;
  actor: Principal;
  sessionId: string;
  source: ResourceSource;
}
interface Ticket extends Context {
  entity: z.infer<typeof entityInfo>;
  expires: number;
  shape?: Shape;
}
interface CacheEntry {
  context: Context;
  expires: number;
  value: Promise<unknown>;
}
const types = z.strictObject({
  entities: z.array(entityInfo).max(4096),
  complete: z.literal(true),
});
const description = z.strictObject({ schema: resourceSchema, complete: z.literal(true) });
const page = z.strictObject({
  rows: z.array(recordSchema).max(100),
  hasMore: z.boolean().nullable(),
});
const idField = "cocoRecordId";
const isModel = (actor: Principal) => actor.actorId === "coco-agent";
function shared(provider: ResourceProvider, shape: Shape, key: string) {
  return (
    provider.def.modelFields?.[shape.entity.key]?.includes(key) &&
    shape.fields[key]?.shareable === true
  );
}
function matches(query: string, text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .includes(query.trim().normalize("NFKC").toLowerCase());
}
function slice<T>(items: T[], offset: number) {
  return {
    matches: items.slice(offset, offset + 8),
    nextOffset: items.length > offset + 8 ? offset + 8 : null,
  };
}
export class ResourceSchemas {
  onDirectory?: (ctx: Context, identities: ReadonlyMap<string, string>) => void;
  onSchema?: (ctx: Context, shape: Shape) => void;
  private readonly refs = new Map<string, Ticket>();
  private readonly cache = new Map<string, CacheEntry>();
  constructor(
    private readonly registry: ResourceRegistry,
    private readonly now: () => number,
  ) {}
  private current(ctx: Context) {
    return (
      this.registry.providers.has(ctx.provider) && equal(ctx.source, ctx.provider.source(ctx.actor))
    );
  }
  sweep(sessionId?: string) {
    for (const [key, t] of this.refs)
      if (
        t.sessionId === sessionId ||
        t.expires <= this.now() ||
        !this.registry.providers.has(t.provider)
      )
        this.refs.delete(key);
    for (const [key, entry] of this.cache)
      if (
        entry.context.sessionId === sessionId ||
        entry.expires <= this.now() ||
        !this.registry.providers.has(entry.context.provider)
      )
        this.cache.delete(key);
  }
  private issue(t: Ticket) {
    for (const [id, old] of this.refs)
      if (
        old.provider === t.provider &&
        old.sessionId === t.sessionId &&
        old.actor.actorId === t.actor.actorId &&
        equal(old.source, t.source) &&
        equal(old.entity, t.entity) &&
        equal(old.shape, t.shape) &&
        old.expires > this.now()
      )
        return id;
    const key = randomUUID();
    if (this.refs.size >= 512) this.refs.delete(this.refs.keys().next().value as string);
    this.refs.set(key, t);
    return key;
  }
  private lookup(access: Access, ref: string, hasShape: boolean) {
    this.sweep();
    const ticket = this.refs.get(ref);
    if (
      !ticket ||
      ticket.actor.actorId !== access.actor.actorId ||
      ticket.sessionId !== access.sessionId ||
      !!ticket.shape !== hasShape ||
      !this.current({ ...ticket, actor: access.actor })
    )
      throw unavailableSchema();
    return { ...ticket, actor: access.actor };
  }
  // Cache only complete snapshots. Refresh supersedes any in-flight response for the same key.
  private async load(
    ctx: Context,
    entity: string | undefined,
    mode: "browse" | "refresh" | "verify",
  ) {
    const { provider, source, actor, sessionId } = ctx;
    const key = JSON.stringify([
      provider.owner,
      provider.def.key,
      source,
      actor.actorId,
      actor.scopes,
      actor.kind === "user" ? actor.roles : [],
      sessionId,
      entity,
    ]);
    const cached = this.cache.get(key);
    if (!this.current(ctx)) throw changedSchema();
    if (
      mode !== "refresh" &&
      cached &&
      cached.context.provider === provider &&
      cached.expires > this.now() &&
      (mode === "browse" || cached.expires === Infinity)
    )
      return cached.value;
    if (!cached && this.cache.size >= 128) {
      const stale = [...this.cache.entries()].find(([, entry]) => entry.expires !== Infinity);
      if (!stale) throw unavailableSchema();
      this.cache.delete(stale[0]);
    }
    const entry: CacheEntry = {
      context: { provider, source, sessionId, actor },
      expires: Infinity,
      value: Promise.resolve(),
    };
    this.cache.set(key, entry);
    entry.value = (async () => {
      try {
        const raw = await provider.read(
          actor,
          entity ? { kind: "describe", entity, source } : { kind: "discover", source },
        );
        if (this.cache.get(key) !== entry || !this.current(ctx)) throw changedSchema();
        if (Buffer.byteLength(JSON.stringify(raw)) > 1048576) throw unavailableSchema();
        let value: unknown;
        if (entity) {
          const parsed = description.safeParse(raw);
          if (!parsed.success) throw unavailableSchema();
          if (parsed.data.schema.entity.key !== entity) throw changedSchema();
          value = parsed.data.schema;
          this.onSchema?.(ctx, parsed.data.schema);
        } else {
          const parsed = types.safeParse(raw);
          if (
            !parsed.success ||
            new Set(parsed.data.entities.map((e) => e.key)).size !== parsed.data.entities.length
          )
            throw unavailableSchema();
          value = parsed.data.entities;
          const identities = new Map(parsed.data.entities.map((e) => [e.key, e.identity]));
          for (const [ref, t] of this.refs) {
            if (
              t.provider === provider &&
              t.actor.actorId === actor.actorId &&
              equal(t.source, source) &&
              identities.get(t.entity.key) !== t.entity.identity
            )
              this.refs.delete(ref);
          }
          this.onDirectory?.(ctx, identities);
        }

        entry.expires = this.now() + 30000;
        return value;
      } catch (error) {
        if (this.cache.get(key) === entry) this.cache.delete(key);
        throw error instanceof AppError ? error : unavailableSchema();
      }
    })();
    return entry.value;
  }
  providers(access: Access, query = "", offset = 0) {
    const items = [];
    for (const p of this.registry.providers) {
      if (isModel(access.actor) && !p.def.modelFields) continue;
      if (matches(query, `${p.owner} ${p.def.key}`) && p.source(access.actor))
        items.push({ owner: p.owner, provider: p.def.key });
    }
    return slice(items, offset);
  }
  async discover(
    access: Access,
    query = "",
    offset = 0,
    refresh = false,
    owner?: string,
    providerKey?: string,
  ) {
    this.sweep();
    const matchesList = [];
    for (const provider of this.registry.providers) {
      if ((owner && owner !== provider.owner) || (providerKey && providerKey !== provider.def.key))
        continue;
      if (isModel(access.actor) && !provider.def.modelFields) continue;
      const source = provider.source(access.actor);
      if (!source) continue;
      const ctx = { ...access, provider, source };
      const entities = (await this.load(
        ctx,
        undefined,
        refresh ? "refresh" : isModel(access.actor) ? "verify" : "browse",
      )) as Ticket["entity"][];
      for (const entity of entities) {
        if (isModel(access.actor) && !Object.hasOwn(provider.def.modelFields ?? {}, entity.key))
          continue;
        if (matches(query, [provider.owner, provider.def.key, entity.key, entity.label].join(" ")))
          matchesList.push({ ctx, entity });
      }
    }
    // Resolve a linked type before paginating fuzzy results. Preserve provider order within ties.
    if (query)
      matchesList.sort((a, b) => Number(b.entity.key === query) - Number(a.entity.key === query));
    const result = slice(matchesList, offset);
    return {
      ...result,
      matches: result.matches.map(({ ctx, entity }) => {
        if (!this.current(ctx)) throw changedSchema();
        return {
          owner: ctx.provider.owner,
          provider: ctx.provider.def.key,
          key: entity.key,
          label: entity.label,
          typeRef: this.issue({ ...ctx, entity, expires: this.now() + 300000 }),
        };
      }),
    };
  }
  private async shape(ticket: Ticket, mode: "browse" | "refresh" | "verify") {
    let schema = (await this.load(ticket, ticket.entity.key, mode)) as Shape;
    if (mode === "browse" && schema.entity.identity !== ticket.entity.identity)
      schema = (await this.load(ticket, ticket.entity.key, "verify")) as Shape;
    if (
      schema.entity.key !== ticket.entity.key ||
      schema.entity.identity !== ticket.entity.identity ||
      !this.current(ticket)
    )
      throw changedSchema();
    return schema;
  }
  async field(access: Access, ref: string, key: string) {
    const ticket = this.lookup(access, ref, false);
    const shape = await this.shape(ticket, "verify");
    if (!this.refs.has(ref) || ticket.expires <= this.now()) throw unavailableSchema();
    const field = shape.fields[key]?.field;
    if (!shared(ticket.provider, shape, key) || !field) throw unavailableSchema();
    return structuredClone(field);
  }
  async describe(access: Access, ref: string, query = "", offset = 0, refresh = false) {
    const ticket = this.lookup(access, ref, false);
    const shape = await this.shape(
      ticket,
      refresh ? "refresh" : isModel(access.actor) ? "verify" : "browse",
    );
    if (!this.refs.has(ref) || ticket.expires <= this.now()) throw unavailableSchema();
    const fields = Object.entries(shape.fields)
      .filter(
        ([key, { field }]) =>
          matches(query, `${key} ${field.label}`) &&
          (!isModel(access.actor) || shared(ticket.provider, shape, key)),
      )
      .map(([key, { field }]) => ({ key, field }));
    return {
      schemaRef: this.issue({ ...ticket, shape }),
      titleField: isModel(access.actor) ? undefined : shape.titleField,
      ...structuredClone(slice(fields, offset)),
    };
  }
  async query(access: Access, ref: string, keys: string[], offset = 0, limit = 20) {
    const ticket = this.lookup(access, ref, true);
    const { provider, source, entity, actor } = ticket;
    const shape = ticket.shape;
    if (!shape) throw unavailableSchema();
    const def = provider.def;
    const a = def.action?.entity === entity.key ? def.action : undefined;
    const model = isModel(actor);
    const writable =
      a &&
      !model &&
      a.accepts(structuredClone(shape)) === true &&
      a.inputs.every((k) => shape.fields[k]?.writable === true) &&
      (a.dependsOn ?? a.inputs).every((k) => Object.hasOwn(shape.fields, k))
        ? a
        : undefined;
    const selected = [
      ...new Set([shape.titleField, ...keys, ...(writable?.dependsOn ?? writable?.inputs ?? [])]),
    ];
    if (
      !keys.length ||
      keys.length !== new Set(keys).size ||
      selected.length > 64 ||
      selected.some(
        (k) =>
          k === idField ||
          !Object.hasOwn(shape.fields, k) ||
          (model && !shared(provider, shape, k)),
      )
    )
      throw unavailableSchema();
    const fields = Object.fromEntries(selected.map((k) => [k, shape.fields[k]?.field]));
    const readId = def.read.operationId;
    const allowed = writable?.proposalFields?.filter(
      (k) => selected.includes(k) && shared(provider, shape, k),
    );
    const action = writable && {
      label: writable.label,
      operation: writable.operation,
      inputs: writable.inputs,
      dependsOn: writable.dependsOn,
      prepareInput: writable.prepareInput,
      validate: writable.validate,
    };
    const parsed = parseResource(provider.owner, {
      version: 1,
      key: entity.key,
      label: entity.label,
      fields,
      titleField: shape.titleField,
      queries: {
        list: { operationId: readId },
        get: {
          operationId: readId,
          prepareInput: ({ entityId }: { entityId: string }) => ({
            kind: "get",
            source: { ...source },
            entity: entity.key,
            fields: [...selected],
            id: entityId,
          }),
        },
      },
      binding: {
        system: def.system,
        idField,
        entityType: entity.key,
        source: ({ principal }: { principal: Principal }) => provider.source(principal),
      },
      actions: writable ? { [writable.key]: action } : undefined,
      proposalFields: writable?.inputs.every((k) => allowed?.includes(k)) ? allowed : undefined,
    });
    const relevant = [...new Set([shape.titleField, ...(parsed.action?.dependsOn ?? [])])];
    const stamp = digest([
      source.scope,
      entity.identity,
      writable?.operation.operationId ?? null,
      relevant.map((k) => [k, fieldRule(shape, k)]),
    ]);
    const compatible = (
      live: Shape,
      requested: readonly string[],
      write: boolean,
      share: readonly string[] = [],
    ) => {
      if (live.entity.identity !== entity.identity || live.titleField !== shape.titleField)
        return false;
      if (
        requested.some(
          (k) =>
            !equal(fieldRule(shape, k), fieldRule(live, k)) ||
            (model && !shared(provider, live, k)),
        )
      )
        return false;
      if (share.some((k) => !shared(provider, live, k))) return false;
      return (
        !write ||
        (!!writable &&
          writable.inputs.every((k) => live.fields[k]?.writable === true) &&
          writable.accepts(structuredClone(live)) === true)
      );
    };
    const verify = async (
      principal: Principal,
      requested: readonly string[] = selected,
      write = false,
      share?: readonly string[],
    ) => {
      const live = await this.shape({ ...ticket, actor: principal }, "verify");
      if (
        !requested.length &&
        selected.some(
          (k) => !Object.hasOwn(live.fields, k) || (model && !shared(provider, live, k)),
        )
      )
        throw changedSchema();
      if (!compatible(live, write ? [...relevant, ...requested] : requested, write, share))
        throw changedSchema();
    };
    const resource: ResourceRegistration = {
      ...parsed,
      owner: provider.owner,
      list: undefined,
      get: undefined,
      privateOperations: provider.operations,
      dynamic: { provider, identity: entity.identity, stamp, verify, compatible },
    };
    await verify(actor, selected, !!writable);
    const raw = await provider.read(actor, {
      kind: "list",
      source,
      entity: entity.key,
      fields: [...selected],
      offset,
      limit,
    });
    const data = page.safeParse(structuredClone(raw));
    if (!data.success || data.data.rows.length > limit) throw unavailableSchema();
    await verify(actor, selected, !!writable);
    if (ticket.expires <= this.now() || !this.refs.has(ref)) throw unavailableSchema();
    const rows = data.data.rows.map((row) => {
      if (row.type !== entity.key || row.scope !== source.scope) throw changedSchema();
      return { ...project(parsed.spec, row.values), [idField]: row.id };
    });
    const preview = model
      ? rows.slice(0, 5).map((row) => proposalValues(parsed.spec, row, keys))
      : [];
    return { resource, source, rows, preview, hasMore: data.data.hasMore };
  }
}
