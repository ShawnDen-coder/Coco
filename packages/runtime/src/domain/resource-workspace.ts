import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { AppError } from "../errors.js";
import {
  changed,
  type Page,
  type ResourceCatalog,
  type ResourceRow,
  unavailable,
} from "./resource-catalog.js";
import { pick, proposalValues, type Values, validateInput } from "./resource-contract.js";

interface Edit {
  row: ResourceRow;
  before: Values;
  after: Values;
}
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

export function stale(message = "STALE_DRAFT"): never {
  throw new AppError("CONFLICT", message);
}
function invalid(): never {
  throw new AppError("BAD_REQUEST", "Invalid selection or proposal");
}

export class ResourceWorkspace {
  readonly workspaceRef = randomUUID();
  readonly drafts = new Map<string, Values>();
  readonly dispatched = new Map<ResourceRow, Values>();
  private readonly versions = new Map<string, number>();
  private readonly undoStack: Edit[][] = [];
  private readonly redoStack: Edit[][] = [];
  private proposal?: Proposal;
  private proposalRevision = 0;
  revision = 0;
  closed = false;
  constructor(
    readonly page: Page,
    readonly catalog: ResourceCatalog,
    private readonly onChange: (row: ResourceRow) => void,
  ) {}
  get spec() {
    return this.page.origin.resource.spec;
  }
  get action() {
    const action = this.page.origin.resource.action;
    if (!action) throw unavailable();
    return action;
  }
  check() {
    if (this.closed || !this.catalog.valid(this.page)) throw unavailable();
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
  version(row: ResourceRow) {
    return this.versions.get(row.rowRef) ?? 0;
  }
  expect(row: ResourceRow, version: number) {
    this.check();
    if (this.version(row) !== version) stale();
  }
  values(row: ResourceRow) {
    return { ...row.base, ...this.drafts.get(row.rowRef) };
  }
  private async matches(
    row: ResourceRow,
    additional: readonly string[] = [],
    allowDispatched = false,
  ) {
    const remote = await this.catalog.detail(this.page, row);
    this.check();
    const keys = [
      this.spec.titleField,
      ...(this.page.origin.resource.action?.dependsOn ?? Object.keys(row.base)),
      ...additional,
    ];
    const actual = pick(remote, keys);
    if (equal(actual, pick(row.base, keys))) return true;
    // A write may already be visible to GET while its receipt is still in transit.
    const pending = allowDispatched && this.dispatched.get(row);
    return !!pending && equal(actual, pick({ ...row.base, ...pending }, keys));
  }
  async verify(row: ResourceRow, additional: readonly string[] = []) {
    if (!(await this.matches(row, additional))) throw changed();
  }
  read() {
    this.check();
    return structuredClone({
      workspaceRef: this.workspaceRef,
      revision: this.revision,
      expiresAt: this.page.origin.expiresAt,
      canUndo: !!this.undoStack.length,
      canRedo: !!this.redoStack.length,
      rows: [...this.page.rows.values()].map((row) => ({
        rowRef: row.rowRef,
        revision: this.version(row),
        base: row.base,
        values: this.values(row),
        dirty: this.drafts.has(row.rowRef),
      })),
    });
  }
  private apply(group: Edit[], direction: "before" | "after") {
    if (!group.length) return;
    this.revision++;
    for (const { row, ...change } of group) {
      const values = change[direction];
      if (equal(values, pick(row.base, this.action.inputs))) this.drafts.delete(row.rowRef);
      else this.drafts.set(row.rowRef, values);
      this.versions.set(row.rowRef, this.revision);
      this.onChange(row);
    }
  }
  private commit(group: Edit[]) {
    if (!group.length) return;
    this.apply(group, "after");
    this.undoStack.push(group);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  private patch(row: ResourceRow, input: Values) {
    validateInput(this.spec, this.action, row.base, input);
    return {
      row,
      before: pick(this.values(row), this.action.inputs),
      after: structuredClone(input),
    };
  }
  async edit(ref: string, key: string, input: Values, expected: number) {
    const row = this.row(ref);
    this.expect(row, expected);
    if (key !== this.action.key) invalid();
    const change = this.patch(row, input);
    if (!(await this.matches(row, [], true))) throw changed();
    this.expect(row, expected);
    if (!equal(change.before, change.after)) this.commit([change]);
    return this.read();
  }
  history(direction: "undo" | "redo", expected: number) {
    this.check();
    if (this.revision !== expected) stale();
    const undo = direction === "undo";
    const from = undo ? this.undoStack : this.redoStack;
    const group = from.at(-1);
    if (!group) stale();
    const field = undo ? "before" : "after";
    for (const change of group)
      validateInput(this.spec, this.action, change.row.base, change[field]);
    from.pop();
    this.apply(group, field);
    (undo ? this.redoStack : this.undoStack).push(group);
    return this.read();
  }
  /** A receipt advances the working baseline, never the historical snapshot. */
  rebase(row: ResourceRow, remote: Values, sentRevision: number) {
    const current = pick(this.values(row), this.action.inputs);
    const newer = this.version(row) !== sentRevision;
    for (const stack of [this.undoStack, this.redoStack]) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const entries = stack[i]?.filter((c) => c.row !== row);
        if (entries?.length) stack[i] = entries;
        else stack.splice(i, 1);
      }
    }
    row.base = remote;
    this.drafts.delete(row.rowRef);
    const before = pick(remote, this.action.inputs);
    if (newer && !equal(before, current)) {
      const group = [{ row, before, after: current }];
      this.apply(group, "after");
      this.undoStack.push(group);
      if (this.undoStack.length > 100) this.undoStack.shift();
    } else {
      this.versions.set(row.rowRef, ++this.revision);
      this.onChange(row);
    }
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
    };
    this.proposal = proposal;
    await Promise.all(rows.map((row) => this.verify(row, fields)));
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
    if (item.accepted || equal(item.base, item.suggestion) || equal(current, item.suggestion))
      return "unchanged";
    return this.version(item.row) === item.revision ? "ready" : "conflict";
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
        if (!(await this.matches(item.row))) drifted.add(itemId);
      }),
    );
    this.active(id, revision);
    const accepted: string[] = [],
      unchanged: string[] = [],
      conflicts: string[] = [];
    const changes: Edit[] = [];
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
        changes.push(this.patch(item.row, item.suggestion));
        accepted.push(itemId);
      }
    }
    this.commit(changes);
    for (const { item, itemId } of selected) if (accepted.includes(itemId)) item.accepted = true;
    return { accepted, unchanged, conflicts, workspace: this.read() };
  }
}
