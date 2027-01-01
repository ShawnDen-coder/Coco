import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";

import { AppError } from "../errors.js";
import { assertApprovalUsable } from "./approvals.js";
import { hasRole } from "./auth.js";
import { computeCanonicalArgsHash as digest } from "./canonical.js";
import type { OperationPreview, PreparedOperation } from "./operations.js";
import { type Access, changed, type ResourceRow, unavailable } from "./resource-catalog.js";
import { pick, type Values, validateInput } from "./resource-contract.js";
import { stale } from "./resource-draft.js";
import type { ResourceWorkspace } from "./resource-workspace.js";
import { executeUiOperation } from "./ui-action-execution.js";
import { rowToState, type UiActionStateStore } from "./ui-action-state.js";
import type { UiActionRegistryOptions, UiActionStateRecord } from "./ui-action-types.js";

interface Preview {
  work: ResourceWorkspace;
  row: ResourceRow;
  revision: number;
  input: Values;
  baseline: Values;
  id: string;
  expiresAt: number;
  expected: OperationPreview;
  lock: string;
  refreshing?: Promise<Refresh>;
  refreshed?: Refresh;
}
type Refresh = "updated" | "different" | "unavailable";

function actorPrefix(access: Access) {
  return `resource:${digest(access.actor.actorId)}:`;
}
function lockFor(work: ResourceWorkspace, row: ResourceRow) {
  // Independent of session, activation and connection revision: a reload cannot bypass unknown.
  const resource = work.page.origin.resource;
  const identity = resource.dynamic
    ? [resource.spec.binding?.system, resource.spec.key, row.target.entityId]
    : row.uri;
  return `resource:${digest([resource.owner, row.target.connectionRef, identity])}`;
}

function checkDiff(
  work: ResourceWorkspace,
  row: ResourceRow,
  input: Values,
  preview: OperationPreview,
) {
  const fields = new Set(work.action.inputs.filter((k) => !equal(row.base[k], input[k])));
  if (
    !fields.size ||
    preview.affectedRows !== 1 ||
    !equal(preview.targetUris, [row.uri]) ||
    typeof preview.preimageHash !== "string" ||
    !preview.preimageHash ||
    preview.preimageHash.length > 128 ||
    preview.diffs.length !== fields.size
  )
    throw changed();
  const diffs = preview.diffs.map(({ targetUri, field, before, after }) => {
    if (
      targetUri !== row.uri ||
      !fields.delete(field) ||
      !equal(row.base[field], before) ||
      !equal(input[field], after)
    )
      throw changed();
    return { targetUri, field, before, after };
  });
  return {
    targetUris: [row.uri],
    affectedRows: 1,
    diffs,
    preimageHash: digest(preview.preimageHash),
    effectiveRiskLevel: preview.effectiveRiskLevel,
    canonicalArgsHash: preview.canonicalArgsHash,
  };
}

export class ResourceExecution {
  private readonly previews = new Map<string, Preview>();
  constructor(
    private readonly store: Pick<
      UiActionStateStore,
      "getRow" | "upsertState" | "recordOutcomeEffects" | "occupiedTarget" | "updateOutcome"
    >,
    private readonly options: UiActionRegistryOptions,
  ) {}
  private prepare(work: ResourceWorkspace, row: ResourceRow, input: Values) {
    const action = work.action;
    validateInput(work.spec, action, row.base, input);
    const id = action.operation.operationId;
    const raw = action.prepareInput(Object.freeze({ ...row.target }), structuredClone(input));
    const op = work.page.origin.resource.privateOperations.prepare(id, raw, {
      principal: work.page.actor,
      scope: row.target.scope,
    });
    const assertSource = () => work.catalog.assertSource(work.page, row, id, op.args);
    assertSource();
    return { op, assertSource };
  }

  async preview(work: ResourceWorkspace, ref: string, revision: number) {
    const row = work.row(ref);
    work.expect(row, revision);
    const input = work.pending(ref);
    if (!input) stale();
    await work.verify(row);
    work.expect(row, revision);
    const { op, assertSource } = this.prepare(work, row, input);
    const expected = checkDiff(work, row, input, await op.preview());
    if (work.page.origin.resource.dynamic) await work.verify(row);
    work.expect(row, revision);
    assertSource();
    this.sweep();
    if (this.previews.size >= 256)
      throw new AppError("TOO_MANY_REQUESTS", "Too many active previews");
    const id = actorPrefix(work.page) + randomUUID();
    const expiresAt = Math.min(work.page.origin.expiresAt, work.catalog.now() + 300000);
    this.previews.set(id, {
      work,
      row,
      revision,
      input,
      baseline: row.base,
      id,
      expiresAt,
      expected,
      lock: lockFor(work, row),
    });
    return {
      previewRef: id,
      expiresAt,
      owner: work.page.origin.resource.owner,
      scope: row.target.scope,
      title: row.base[work.spec.titleField],
      entityId: row.target.entityId,
      label: work.action.label,
      risk: expected.effectiveRiskLevel,
      diffs: structuredClone(expected.diffs),
    };
  }

  invalidate(work: ResourceWorkspace, row?: ResourceRow) {
    for (const p of this.previews.values())
      if (p.work === work && (!row || p.row === row)) this.cancel(p);
  }
  private cancel(p: Preview) {
    const prior = this.store.getRow(p.work.page.sessionId, p.id);
    if (prior?.status === "needs_approval") {
      if (prior.approvalId)
        this.options.approvals?.markSuperseded(prior.approvalId, "Resource preview expired");
      this.store.updateOutcome(prior, "conflict", { error: "Resource preview expired" });
    }
    // Keep an applied write until verified, but never let a changed draft dispatch.
    if (prior?.status !== "in_flight" && prior?.status !== "applied") this.previews.delete(p.id);
  }
  sweep() {
    for (const p of this.previews.values()) {
      const { work } = p;
      if (!work.closed && work.catalog.valid(work.page)) {
        try {
          work.catalog.check(work.page, p.row);
        } catch (error) {
          if (error instanceof AppError && error.code === "NOT_FOUND") {
            work.revoke();
            this.cancel(p);
          }
        }
      }
      if (work.closed || !work.catalog.valid(work.page) || work.catalog.now() >= p.expiresAt) {
        this.cancel(p);
        this.previews.delete(p.id);
      }
    }
  }
  private state(access: Access, id: string) {
    if (!id.startsWith(actorPrefix(access))) throw unavailable();
    const row = this.store.getRow(access.sessionId, id);
    return row && this.reconcile(row);
  }
  private reconcile(row: NonNullable<ReturnType<UiActionStateStore["getRow"]>>) {
    if (row.status === "unknown" && row.changesetId) {
      const result = this.options.changesets?.get(row.changesetId)?.steps[0]?.outcome;
      if (result === "confirmed" || result === "rejected")
        return this.store.updateOutcome(row, result === "confirmed" ? "applied" : "rejected", {
          outcome: result,
          settled: true,
        });
    }
    return rowToState(row);
  }
  private statusOf(record: UiActionStateRecord, refresh?: Refresh) {
    return {
      actionId: record.actionId,
      status: record.status,
      approvalId: record.approvalId,
      changesetId: record.changesetId,
      refresh,
    };
  }
  status(access: Access, id: string) {
    this.sweep();
    const record = this.state(access, id);
    if (!record) throw unavailable();
    return this.statusOf(record, this.previews.get(id)?.refreshed);
  }

  private async refresh(p: Preview): Promise<Refresh> {
    const { work, row, input, revision } = p;
    try {
      const remote = await work.catalog.detail(work.page, row);
      if (work.page.origin.resource.dynamic) await work.rules();
      work.check();
      if (row.base !== p.baseline) return "different";
      if (
        !equal(
          pick(remote, work.action.dependsOn),
          pick({ ...row.base, ...input }, work.action.dependsOn),
        )
      )
        return "different";
      work.rebase(row, remote, revision);
      return "updated";
    } catch {
      return "unavailable";
    }
  }
  async reread(access: Access, id: string) {
    this.sweep();
    const record = this.state(access, id);
    const p = this.previews.get(id);
    if (record?.status !== "applied") throw unavailable();
    if (!p || p.work.page.sessionId !== access.sessionId)
      return this.statusOf(record, "unavailable");
    p.work.page.actor = access.actor;
    if (p.refreshed !== "updated") {
      p.refreshing ??= this.refresh(p);
      p.refreshed = await p.refreshing;
      p.refreshing = undefined;
    }
    return this.statusOf(record, p.refreshed);
  }

  async submit(access: Access, id: string, approvalId?: string) {
    if (!hasRole(access.actor, "operator")) throw unavailable();
    this.sweep();
    const prior = this.state(access, id);
    if (prior && (!approvalId || prior.status !== "needs_approval"))
      return this.statusOf(prior, this.previews.get(id)?.refreshed);
    const p = this.previews.get(id);
    if (!p || p.work.page.sessionId !== access.sessionId) throw unavailable();
    const { work, row, revision, input, expected, lock } = p;
    work.page.actor = access.actor;
    const { resource } = work.page.origin;
    const targetScope = lock;
    if (approvalId) {
      if (!prior || prior.approvalId !== approvalId || !this.options.approvals) throw unavailable();
      assertApprovalUsable(this.options.approvals, approvalId, {
        targetScope,
        actor: access.actor,
      });
    } else {
      // The UI state row is reserved synchronously before executeUiOperation's first await.
      const busy = this.store.occupiedTarget(lock);
      if (
        busy &&
        ["pending", "needs_approval", "in_flight", "unknown"].includes(this.reconcile(busy).status)
      )
        throw new AppError("CONFLICT", "Resource target already pending or unknown");
    }
    const prepareBound = () => {
      try {
        work.expect(row, revision);
        return this.prepare(work, row, input);
      } catch (error) {
        this.cancel(p);
        throw error;
      }
    };
    const { op, assertSource } = prepareBound();
    const assertCurrent = () => {
      if (this.previews.get(id) !== p || work.catalog.now() >= p.expiresAt) stale();
      work.expect(row, revision);
      assertSource();
      if (digest(op.args) !== expected.canonicalArgsHash) throw changed();
    };
    // The approval and ChangeSet persist a commitment, not connector arguments or credentials.
    const args = {
      resourceIntent: digest([
        id,
        lock,
        work.action.key,
        revision,
        expected,
        resource.dynamic?.stamp ?? null,
      ]),
    };
    const prepared: PreparedOperation = {
      args,
      preview: async () => {
        assertCurrent();
        await work.verify(row);
        assertCurrent();
        const live = checkDiff(work, row, input, await op.preview());
        if (resource.dynamic) await work.verify(row);
        assertCurrent();
        if (!equal(live, expected)) throw changed();
        return { ...live, canonicalArgsHash: digest(args) };
      },
      execute: async () => {
        try {
          work.dispatch(row, input);
          const result = await op.execute();
          return {
            outcome:
              result.outcome === "confirmed" || result.outcome === "rejected"
                ? result.outcome
                : "unknown",
          };
        } catch {
          return { outcome: "unknown" };
        }
      },
    };
    try {
      const record = await executeUiOperation(
        {
          actionId: id,
          sessionId: access.sessionId,
          actionType: lock,
          targetScope,
          approvalId,
          actor: access.actor,
          operationId: work.action.operation.operationId,
          params: args,
          label: work.action.key,
          expectedPreimageHash: expected.preimageHash,
          entityUris: [row.uri],
        },
        { ...this.options, operations: resource.privateOperations },
        this.store,
        { prepared, assertCurrent, invalidationUri: row.invalidationUri },
      );
      if (record.status === "applied") return await this.reread(access, id);
      return this.statusOf(record);
    } finally {
      work.dispatch(row);
    }
  }
}
