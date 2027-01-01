import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { AppError } from "../errors.js";
import {
  changed,
  MissingRecord,
  type Page,
  type ResourceCatalog,
  type ResourceRow,
  unavailable,
} from "./resource-catalog.js";
import { pick, proposalValues, type Values, validateInput } from "./resource-contract.js";
import { classifyProposal, DraftHistory, stale } from "./resource-draft.js";
import type { Shape } from "./resource-provider.js";

interface ProposalItem {
  row: ResourceRow;
  base: Values;
  revision: number;
  suggestion?: Values;
  itemId?: string;
  accepted?: boolean;
}
interface Proposal {
  id: string;
  revision: number;
  items: Map<string, ProposalItem>;
  ready: boolean;
  fields: string[];
}
export interface Candidate {
  target: string;
  actionKey: string;
  input: Values;
}
export interface Decision {
  itemId: string;
  expectedRevision: number;
}

function invalid(): never {
  throw new AppError("BAD_REQUEST", "Invalid selection or proposal");
}

export class ResourceWorkspace {
  readonly workspaceRef = randomUUID();
  private readonly dispatched = new Map<ResourceRow, Values>();
  private readonly draft: DraftHistory<ResourceRow>;
  get revision() {
    return this.draft.revision;
  }
  pending(ref: string) {
    return this.draft.pending(ref);
  }
  dispatch(row: ResourceRow, input?: Values) {
    if (input) this.dispatched.set(row, input);
    else this.dispatched.delete(row);
  }
  private proposal?: Proposal;
  private proposalRevision = 0;
  closed = false;
  private frozen = false;
  observe(live: Shape) {
    const { dynamic, action } = this.page.origin.resource;
    if (!dynamic) return false;
    const keys = [this.spec.titleField, ...(action?.dependsOn ?? [])];
    if (!dynamic.compatible(live, keys, !!action)) this.frozen = true;
    if (
      this.proposal &&
      (this.frozen || !dynamic.compatible(live, this.proposal.fields, true, this.proposal.fields))
    )
      this.proposal = undefined;
    return this.frozen;
  }
  revoke() {
    this.proposal = undefined;
    this.frozen = true;
  }

  constructor(
    readonly page: Page,
    readonly catalog: ResourceCatalog,
    onChange: (row: ResourceRow) => void,
    readonly exclusive = false,
  ) {
    this.draft = new DraftHistory(
      page.origin.resource.action?.inputs ?? [],
      (base, input) => validateInput(this.spec, this.action, base, input),
      onChange,
    );
  }
  get spec() {
    return this.page.origin.resource.spec;
  }
  get action() {
    const action = this.page.origin.resource.action;
    if (!action || this.frozen) throw unavailable();
    return action;
  }
  check() {
    if (this.closed || !this.catalog.valid(this.page)) throw unavailable();
  }
  checkAccess() {
    this.check();
    for (const row of this.page.rows.values()) this.catalog.check(this.page, row);
  }
  row(ref: string) {
    const row = this.page.rows.get(ref);
    if (!row) throw unavailable();
    return row;
  }
  selection(refs: string[]) {
    if (!refs.length || refs.length > 20 || refs.length !== new Set(refs).size) invalid();
    return refs.map((ref) => this.row(ref));
  }
  // One schema boundary around the whole selection, not a schema request
  // per record. Each detail read still checks its source and record identity.
  async verifySelection(rows: ResourceRow[], revisions: readonly number[]) {
    const { action } = this.page.origin.resource;
    const keys = [
      ...new Set([
        this.spec.titleField,
        ...(action?.dependsOn ?? []),
        ...rows.flatMap((row) => Object.keys(row.base)),
      ]),
    ];
    const write = !!action;
    await this.rules(keys, write);
    const maxConcurrentReads = 4;
    for (let start = 0; start < rows.length; start += maxConcurrentReads) {
      this.check();
      await Promise.all(
        rows.slice(start, start + maxConcurrentReads).map(async (row) => {
          const remote = await this.catalog.detail(this.page, row, keys);
          if (!equal(pick(remote, keys), row.base)) throw changed();
        }),
      );
    }
    await this.rules(keys, write);
    this.checkAccess();
    for (const [index, row] of rows.entries()) this.expect(row, revisions[index] ?? -1);
  }
  version(row: ResourceRow) {
    return this.draft.version(row);
  }
  expect(row: ResourceRow, version: number) {
    this.check();
    if (this.version(row) !== version) stale();
  }
  values(row: ResourceRow) {
    return this.draft.values(row);
  }
  private async matches(
    row: ResourceRow,
    additional: readonly string[] = [],
    allowDispatched = false,
  ) {
    const keys = [
      this.spec.titleField,
      ...(this.page.origin.resource.action?.dependsOn ?? Object.keys(row.base)),
      ...additional,
    ];
    const { dynamic, action } = this.page.origin.resource;
    if (dynamic) await this.rules(keys, !!action);
    const remote = await this.catalog.detail(this.page, row, keys);
    this.check();
    if (dynamic) await this.rules(keys, !!action);
    const actual = pick(remote, keys);
    if (equal(actual, pick(row.base, keys))) return true;
    // A write may already be visible to GET while its receipt is still in transit.
    const pending = allowDispatched && this.dispatched.get(row);
    return !!pending && equal(actual, pick({ ...row.base, ...pending }, keys));
  }
  async rules(keys?: readonly string[], write = false, share?: readonly string[]) {
    const dynamic = this.page.origin.resource.dynamic;
    if (dynamic) await dynamic.verify(this.page.actor, keys, write, share);
    if (write && this.frozen) throw unavailable();
    this.check();
  }

  async verify(row: ResourceRow, additional: readonly string[] = []) {
    if (!(await this.matches(row, additional))) throw changed();
  }
  read() {
    this.check();
    return structuredClone({
      workspaceRef: this.workspaceRef,
      ...(this.frozen ? { frozen: true } : {}),
      revision: this.revision,
      expiresAt: this.page.origin.expiresAt,
      canUndo: !this.frozen && this.draft.canUndo,
      canRedo: !this.frozen && this.draft.canRedo,
      rows: [...this.page.rows.values()].map((row) => ({
        rowRef: row.rowRef,
        revision: this.version(row),
        base: row.base,
        values: this.values(row),
        dirty: !!this.pending(row.rowRef),
      })),
    });
  }
  async edit(ref: string, key: string, input: Values, expected: number) {
    const row = this.row(ref);
    this.expect(row, expected);
    if (key !== this.action.key) invalid();
    const change = this.draft.patch(row, input);
    if (!(await this.matches(row, [], true))) throw changed();
    if (this.page.origin.resource.dynamic) await this.rules([], true);
    this.expect(row, expected);
    if (!equal(change.before, change.after)) this.draft.commit([change]);
    return this.read();
  }
  history(direction: "undo" | "redo", expected: number) {
    this.check();
    if (this.frozen) throw unavailable();
    this.draft.history(direction, expected);
    return this.read();
  }
  rebase(row: ResourceRow, remote: Values, sentRevision: number) {
    this.draft.rebase(row, remote, sentRevision);
  }
  async requestProposal(rowRefs: string[], fields: string[], instruction: string) {
    this.check();
    const { proposalFields } = this.spec;
    if (
      !instruction.trim() ||
      !proposalFields ||
      new Set(fields).size !== fields.length ||
      !fields.every((k) => proposalFields.includes(k)) ||
      !this.action.inputs.every((k) => fields.includes(k))
    )
      invalid();
    const rows = this.selection(rowRefs);
    const items = new Map<string, ProposalItem>();
    const records = rows.map((row, i) => {
      const target = `r${i + 1}`;
      const values = this.values(row);
      items.set(target, {
        row,
        revision: this.version(row),
        base: pick(values, this.action.inputs),
      });
      return { target, values: proposalValues(this.spec, values, fields) };
    });
    const projection = {
      instruction,
      actionKey: this.action.key,
      inputs: pick(this.spec.fields, this.action.inputs),
      records,
    };
    if (Buffer.byteLength(JSON.stringify(projection)) > 8192)
      throw new AppError("BAD_REQUEST", "Proposal context exceeds 8 KiB");
    const proposal: Proposal = {
      id: randomUUID(),
      revision: ++this.proposalRevision,
      items,
      ready: false,
      fields: [...fields],
    };
    this.proposal = proposal;
    await Promise.all(rows.map((row) => this.verify(row, fields)));
    if (this.page.origin.resource.dynamic) await this.rules(fields, true, fields);
    this.check();
    if (this.proposal !== proposal) stale("STALE_PROPOSAL");
    return {
      proposalId: proposal.id,
      proposalRevision: proposal.revision,
      projection: structuredClone(projection),
    };
  }
  private active(id: string, revision: number) {
    this.check();
    const p = this.proposal;
    if (!p || p.id !== id || p.revision !== revision) stale("STALE_PROPOSAL");
    return p;
  }
  dismiss(id: string, revision: number) {
    this.active(id, revision);
    this.proposal = undefined;
  }
  receive(id: string, revision: number, candidates: Candidate[]) {
    const p = this.active(id, revision);
    if (p.ready) stale("STALE_PROPOSAL");
    if (
      !candidates.length ||
      candidates.length > 20 ||
      Buffer.byteLength(JSON.stringify(candidates)) > 8192 ||
      new Set(candidates.map((c) => c.target)).size !== candidates.length
    )
      invalid();
    const valid = candidates.map(({ target, actionKey, input }) => {
      const item = p.items.get(target);
      if (!item || actionKey !== this.action.key) invalid();
      validateInput(this.spec, this.action, item.row.base, input);
      return { item, suggestion: structuredClone(input) };
    });
    for (const { item, suggestion } of valid) {
      item.itemId = randomUUID();
      item.suggestion = suggestion;
    }
    p.ready = true;
    return this.review(id, revision);
  }
  private classify(item: ProposalItem) {
    const current = pick(this.values(item.row), this.action.inputs);
    return classifyProposal(item, current, this.version(item.row));
  }
  review(id: string, revision: number) {
    const p = this.active(id, revision);
    if (!p.ready) stale("STALE_PROPOSAL");
    return structuredClone(
      [...p.items.values()].flatMap((item) =>
        item.itemId
          ? [
              {
                itemId: item.itemId,
                rowRef: item.row.rowRef,
                currentRevision: this.version(item.row),
                status: this.classify(item),
                base: item.base,
                current: pick(this.values(item.row), this.action.inputs),
                suggestion: item.suggestion,
              },
            ]
          : [],
      ),
    );
  }
  async accept(id: string, revision: number, decisions: Decision[]) {
    const p = this.active(id, revision);
    if (
      !p.ready ||
      !decisions.length ||
      new Set(decisions.map((d) => d.itemId)).size !== decisions.length
    )
      invalid();
    const selected = decisions.map((d) => {
      const item = [...p.items.values()].find((i) => i.itemId === d.itemId);
      if (!item?.suggestion) invalid();
      return { item, ...d };
    });
    const drifted = new Set<string>();
    await Promise.all(
      selected.map(async ({ item, itemId }) => {
        try {
          if (!(await this.matches(item.row, p.fields))) drifted.add(itemId);
        } catch (error) {
          if (!(error instanceof MissingRecord)) throw error;
          drifted.add(itemId);
        }
      }),
    );
    if (this.page.origin.resource.dynamic) await this.rules([], true, p.fields);
    this.active(id, revision);
    const accepted: string[] = [],
      unchanged: string[] = [],
      conflicts: string[] = [];
    const changes = [];
    for (const { item, itemId, expectedRevision } of selected) {
      const state = this.classify(item);
      if (state === "unchanged") unchanged.push(itemId);
      else if (
        drifted.has(itemId) ||
        state === "conflict" ||
        expectedRevision !== this.version(item.row)
      )
        conflicts.push(itemId);
      else if (item.suggestion) {
        changes.push(this.draft.patch(item.row, item.suggestion));
        accepted.push(itemId);
      }
    }
    this.draft.commit(changes);
    for (const { item, itemId } of selected) if (accepted.includes(itemId)) item.accepted = true;
    return { accepted, unchanged, conflicts, workspace: this.read() };
  }
}
