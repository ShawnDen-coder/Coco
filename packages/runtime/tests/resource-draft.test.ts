import { expect, it } from "vitest";
import { classifyProposal, DraftHistory } from "../src/domain/resource-draft.js";

it("preserves later edits across a receipt and rejects stale revisions without a runtime", () => {
  const row = { rowRef: "a", base: { v: 12 } },
    other = { rowRef: "b", base: { v: 1 } };
  const draft = new DraftHistory<typeof row>(
    ["v"],
    () => {},
    () => {},
  );
  draft.commit([draft.patch(row, { v: 17 }), draft.patch(other, { v: 2 })]);
  draft.commit([draft.patch(row, { v: 19 })]);
  draft.rebase(row, { v: 17 }, 1);
  expect(draft.values(row)).toEqual({ v: 19 });
  expect(() => draft.history("undo", 2)).toThrow("STALE_DRAFT");
  draft.history("undo", 3);
  expect(draft.values(row)).toEqual({ v: 17 });
  expect(draft.values(other)).toEqual({ v: 2 });
  draft.history("undo", 4);
  expect(draft.values(other)).toEqual({ v: 1 });
});
it("distinguishes identical, independent and competing proposals, including ABA", () => {
  for (const base of [1, 2, 3])
    for (const v of [1, 2, 3])
      for (const suggestion of [1, 2, 3]) {
        const item = { base: { v: base }, suggestion: { v: suggestion }, revision: 0 };
        expect(classifyProposal(item, { v }, v === base ? 0 : 1)).toBe(
          suggestion === v || suggestion === base ? "unchanged" : v === base ? "ready" : "conflict",
        );
        expect(classifyProposal(item, { v: base }, 2)).toBe(
          base === suggestion ? "unchanged" : "conflict",
        );
      }
});
