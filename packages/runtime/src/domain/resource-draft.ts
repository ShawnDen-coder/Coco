import { isDeepStrictEqual as equal } from "node:util";
import { AppError } from "../errors.js";
export type Values = Record<string, unknown>;
export function pick(values: Values, keys: readonly string[]): Values {
  return Object.fromEntries(
    keys.filter((key) => Object.hasOwn(values, key)).map((key) => [key, values[key]]),
  );
}

export function stale(message = "STALE_DRAFT"): never {
  throw new AppError("CONFLICT", message);
}

export function classifyProposal(
  item: { base: Values; suggestion?: Values; accepted?: boolean; revision: number },
  current: Values,
  revision: number,
) {
  if (item.accepted || equal(item.base, item.suggestion) || equal(current, item.suggestion))
    return "unchanged";
  return revision === item.revision ? "ready" : "conflict";
}
interface Edit<R> {
  row: R;
  before: Values;
  after: Values;
}

export class DraftHistory<R extends { rowRef: string; base: Values }> {
  private readonly drafts = new Map<string, Values>();
  private readonly versions = new Map<string, number>();
  private readonly undoStack: Edit<R>[][] = [];
  private readonly redoStack: Edit<R>[][] = [];

  revision = 0;
  constructor(
    private readonly inputs: readonly string[],
    private readonly validate: (base: Values, input: Values) => void,
    private readonly onChange: (row: R) => void,
  ) {}
  get canUndo() {
    return !!this.undoStack.length;
  }
  get canRedo() {
    return !!this.redoStack.length;
  }
  pending(ref: string) {
    return this.drafts.get(ref);
  }
  version(row: R) {
    return this.versions.get(row.rowRef) ?? 0;
  }
  values(row: R) {
    return { ...row.base, ...this.drafts.get(row.rowRef) };
  }
  private apply(group: Edit<R>[], direction: "before" | "after") {
    if (!group.length) return;
    this.revision++;
    for (const { row, ...change } of group) {
      const values = change[direction];
      if (equal(values, pick(row.base, this.inputs))) this.drafts.delete(row.rowRef);
      else this.drafts.set(row.rowRef, values);
      this.versions.set(row.rowRef, this.revision);
      this.onChange(row);
    }
  }
  commit(group: Edit<R>[]) {
    if (!group.length) return;
    this.apply(group, "after");
    this.undoStack.push(group);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  patch(row: R, input: Values) {
    this.validate(row.base, input);
    return {
      row,
      before: pick(this.values(row), this.inputs),
      after: structuredClone(input),
    };
  }
  history(direction: "undo" | "redo", expected: number) {
    if (this.revision !== expected) stale();
    const undo = direction === "undo";
    const from = undo ? this.undoStack : this.redoStack;
    const group = from.at(-1);
    if (!group) stale();
    const field = undo ? "before" : "after";
    for (const change of group) this.validate(change.row.base, change[field]);
    from.pop();
    this.apply(group, field);
    (undo ? this.redoStack : this.undoStack).push(group);
  }
  /** A receipt advances the working baseline, never the historical snapshot. */
  rebase(row: R, remote: Values, sentRevision: number) {
    const current = pick(this.values(row), this.inputs);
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
    const before = pick(remote, this.inputs);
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
}
