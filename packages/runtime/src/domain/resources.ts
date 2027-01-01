import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import type { DataSnapshotStore } from "./data-snapshots.js";
import type { OperationRegistry } from "./operations.js";
import { type Access, ResourceCatalog, unavailable } from "./resource-catalog.js";
import { ResourceExecution } from "./resource-execution.js";
import { ResourceWorkspace } from "./resource-workspace.js";
import type { DomainDb } from "./storage/db.js";
import type { UiActionRegistryOptions } from "./ui-action-types.js";

interface Handoff {
  work: ResourceWorkspace;
  owner: string;
  viewId: string;
  rowRefs: string[];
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
  const execution = new ResourceExecution(db, options);
  const workspaces = new Map<string, ResourceWorkspace>();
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
  const get = (access: Access, id: string) => {
    sweep();
    const work = workspaces.get(id);
    if (
      !work ||
      work.page.sessionId !== access.sessionId ||
      work.page.actor.actorId !== access.actor.actorId
    )
      throw unavailable();
    work.page.actor = access.actor;
    work.check();
    return work;
  };
  return {
    catalog,
    execution,
    get,
    sweep,
    unregister(owner: string) {
      catalog.unregister(owner);
      sweep();
    },
    open(access: Access, dataRef: string, pageRef: string) {
      sweep();
      const page = catalog.open(access, dataRef, pageRef);
      for (const work of workspaces.values())
        if (work.page.pageRef === pageRef) return get(access, work.workspaceRef).read();
      if (workspaces.size >= 64)
        throw new AppError("TOO_MANY_REQUESTS", "Too many resource workspaces");
      const work: ResourceWorkspace = new ResourceWorkspace(page, catalog, (row) =>
        execution.invalidate(work, row),
      );
      workspaces.set(work.workspaceRef, work);
      catalog.pinned.add(dataRef);
      return work.read();
    },
    discard(access: Access, id: string) {
      const work = get(access, id);
      work.closed = true;
      sweep();
      return { discarded: true };
    },
    async handoff(access: Access, id: string, rowRefs: string[], viewId: string) {
      const work = get(access, id);
      const rows = work.selection(rowRefs);
      await Promise.all(rows.map((row) => work.verify(row, Object.keys(row.base))));
      work.check();
      if (handoffs.size >= 128) throw new AppError("TOO_MANY_REQUESTS", "Too many view contexts");
      const contextRef = randomUUID();
      const owner = work.page.origin.resource.owner;
      const expiresAt = Math.min(work.page.origin.expiresAt, catalog.now() + 60000);
      handoffs.set(contextRef, { work, owner, viewId, rowRefs: [...rowRefs], expiresAt });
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
      work.check();
      if (catalog.now() >= handoff.expiresAt) throw unavailable();
      return { key: work.spec.key, records: structuredClone(rows.map((row) => work.values(row))) };
    },
  };
}
export type ResourceRuntime = ReturnType<typeof createResourceRuntime>;
