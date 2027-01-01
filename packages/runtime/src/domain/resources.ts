import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import type { DataSnapshotStore } from "./data-snapshots.js";
import type { OperationRegistry } from "./operations.js";
import { type Access, ResourceCatalog, sameSource, unavailable } from "./resource-catalog.js";
import { ResourceExecution } from "./resource-execution.js";
import { ResourceWorkspace } from "./resource-workspace.js";
import type { DomainDb } from "./storage/db.js";
import { createUiActionStateStore } from "./ui-action-state.js";
import type { UiActionRegistryOptions } from "./ui-action-types.js";

interface Handoff {
  work: ResourceWorkspace;
  owner: string;
  viewId: string;
  rowRefs: string[];
  revisions: number[];
  expiresAt: number;
}

/** In-memory capabilities never cross a runtime restart. Only action evidence is durable. */
export function createResourceRuntime(
  db: DomainDb,
  options: UiActionRegistryOptions & {
    operations: OperationRegistry;
    dataSnapshots: DataSnapshotStore;
    now?: () => number;
  },
) {
  const catalog = new ResourceCatalog(options.operations, options.dataSnapshots, options.now);
  const execution = new ResourceExecution(createUiActionStateStore(db, options), options);
  const workspaces = new Map<string, ResourceWorkspace>();
  catalog.schemas.onSchema = ({ provider, source, actor }, live) => {
    for (const work of workspaces.values()) {
      const { origin } = work.page;
      if (
        origin.resource.dynamic?.provider === provider &&
        origin.resource.spec.key === live.entity.key &&
        actor.actorId === work.page.actor.actorId &&
        sameSource(source, origin.source) &&
        work.observe(live)
      )
        execution.invalidate(work);
    }
  };
  const handoffs = new Map<string, Handoff>();
  const sweep = (sessionId?: string) => {
    catalog.sweep(sessionId);
    catalog.pinned.clear();
    for (const [id, work] of workspaces) {
      if (work.closed || !catalog.valid(work.page)) {
        work.closed = true;
        workspaces.delete(id);
      } else catalog.pinned.add(work.page.dataRef);
    }
    for (const [id, h] of handoffs)
      if (h.work.closed || h.expiresAt <= catalog.now()) handoffs.delete(id);
    execution.sweep();
  };
  const owned = (access: Access, id: string) => {
    sweep();
    const work = workspaces.get(id);
    if (
      !work ||
      work.page.sessionId !== access.sessionId ||
      work.page.actor.actorId !== access.actor.actorId
    )
      throw unavailable();
    work.page.actor = access.actor;
    return work;
  };
  const get = (access: Access, id: string) => {
    const work = owned(access, id);
    try {
      work.checkAccess();
    } catch (err) {
      work.revoke();
      execution.invalidate(work);
      throw err;
    }
    return work;
  };
  return {
    catalog,
    registry: catalog.registry,
    execution,
    get,
    async read(access: Access, id: string) {
      const work = get(access, id);
      if (work.page.origin.resource.dynamic) await work.rules([], false);
      return work.read();
    },
    async authorized(access: Access, id: string) {
      const work = get(access, id);
      if (work.page.origin.resource.dynamic) {
        await work.rules([], !!work.page.origin.resource.action);
      }
      return work;
    },
    sweep,
    unregister(owner: string) {
      catalog.registry.unregister(owner);
      sweep();
    },
    async open(access: Access, dataRef: string, pageRef: string, exclusive = false) {
      const page = await catalog.open(access, dataRef, pageRef);
      sweep();
      for (const work of workspaces.values())
        if (work.page.pageRef === pageRef) {
          if (exclusive || work.exclusive)
            throw new AppError("CONFLICT", "Page already has a workspace");
          return get(access, work.workspaceRef).read();
        }
      if (workspaces.size >= 64)
        throw new AppError("TOO_MANY_REQUESTS", "Too many resource workspaces");
      const work: ResourceWorkspace = new ResourceWorkspace(
        page,
        catalog,
        (row) => execution.invalidate(work, row),
        exclusive,
      );
      workspaces.set(work.workspaceRef, work);
      catalog.pinned.add(dataRef);
      return work.read();
    },
    discard(access: Access, id: string) {
      const work = owned(access, id);
      work.closed = true;
      sweep();
      return { discarded: true };
    },
    async detail(access: Access, id: string, ref: string) {
      const work = get(access, id);
      const row = work.row(ref);
      const remote = await catalog.detail(work.page, row);
      await work.rules();
      return { remote, values: work.values(row), revision: work.version(row) };
    },
    async handoff(access: Access, id: string, rowRefs: string[], viewId: string) {
      const work = get(access, id);
      const rows = work.selection(rowRefs);
      const revisions = rows.map((row) => work.version(row));
      await Promise.all(rows.map((row) => work.verify(row, Object.keys(row.base))));
      for (const [index, row] of rows.entries()) work.expect(row, revisions[index] ?? -1);
      if (handoffs.size >= 128) throw new AppError("TOO_MANY_REQUESTS", "Too many view contexts");
      const contextRef = randomUUID();
      const owner = work.page.origin.resource.owner;
      const expiresAt = Math.min(work.page.origin.expiresAt, catalog.now() + 60000);
      handoffs.set(contextRef, {
        work,
        owner,
        viewId,
        rowRefs: [...rowRefs],
        revisions,
        expiresAt,
      });
      return { contextRef, owner, viewId, expiresAt };
    },
    // Only a host-resolved view can redeem a context; not exposed to plugins as raw RPC.
    async takeContext(access: Access, contextRef: string, owner: string, viewId: string) {
      sweep();
      const handoff = handoffs.get(contextRef);
      if (!handoff || handoff.owner !== owner || handoff.viewId !== viewId) throw unavailable();
      const work = get(access, handoff.work.workspaceRef);
      handoffs.delete(contextRef);
      const rows = work.selection(handoff.rowRefs);
      await Promise.all(rows.map((row) => work.verify(row, Object.keys(row.base))));
      for (const [index, row] of rows.entries()) work.expect(row, handoff.revisions[index] ?? -1);
      if (catalog.now() >= handoff.expiresAt) throw unavailable();
      return { key: work.spec.key, records: structuredClone(rows.map((row) => work.values(row))) };
    },
  };
}
export type ResourceRuntime = ReturnType<typeof createResourceRuntime>;
