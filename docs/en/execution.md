# Drafts, approvals & recovery

An item is due on the 12th. You move it to the 14th, ask the model for a suggestion and change it again to the 17th. The suggestion arrives: the 16th. **Keep the 17th, flag a conflict and submit nothing.**

This is an offline resource workspace example. Open a local copy of [0007-review.html](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/examples/0007-review.html) in a browser to try it. The prototype simulates suggestions without a model or remote site. The runtime implements the APIs below. The desktop does not yet connect them into this workflow.

## Check the target before editing

This example requires a provider that explicitly declares the `reschedule` action, such as the `dynamic()` test fixture. The read-only declaration alone cannot edit. Use the row the user actually selected from a [resource query](/en/resources) page. The host opens a workspace with `dataRef` and `pageRef`. A row without a `rowRef` is for display only. Row positions, titles and copied business IDs do not confer authority.

```ts
if (!page.pageRef || !selectedRow.rowRef) throw new Error("Unbound row");
const state = await resources.open({
  sessionId,
  dataRef: page.dataRef,
  pageRef: page.pageRef,
});
const work = { sessionId, workspaceRef: state.workspaceRef };
const rowRef = selectedRow.rowRef;
const current = state.rows.find((row) => row.rowRef === rowRef);
if (!current || state.frozen) throw new Error("Row unavailable");
await resources.edit({
  ...work,
  rowRef,
  actionKey: "reschedule",
  input: { dueDate: "2027-06-14" },
  expectedRevision: current.revision,
});
```

`edit`, `undo` and `redo` affect only the working draft. For `edit` and `preview`, use the row revision the user saw. For `undo` and `redo`, use the workspace revision. On `STALE_DRAFT`, call `read` and show the difference. Do not silently replay input against the latest revision. A `handoff` lets only the designated view receive the selected rows once. It cannot expand that selection.

## Compare a suggestion with the draft

`requestProposal` pins the draft at request time and returns only shareable fields and temporary targets. The caller obtains candidates and passes them to `receiveProposal` with the original proposal ID and revision. Receiving a candidate does not imply consent.

| At request | Current draft | Suggestion   | Decision                                                     |
| ---------- | ------------- | ------------ | ------------------------------------------------------------ |
| 14th       | 14th          | 16th         | Available to accept.                                         |
| 14th       | 17th          | 16th         | Both changed differently. Flag a conflict and keep the 17th. |
| 14th       | 17th          | 14th or 17th | Nothing new. Skip it.                                        |

An unrelated suggestion can still be accepted. `review` compares again. `accept` takes only the selected items with their expected revisions. One acceptance is one undo unit. Changing a value and then restoring it still invalidates an earlier review because the revision changed.

## From preview to one write

![Successful path requiring approval. The dashed proposal step is optional. Preview checks the source without writing. The runtime checks again after approval and dispatches one write.](../diagrams/review.svg)

1. **Preview**. The user keeps the 17th. `resources.preview` checks the draft revision, source, remote value and field rules. The external change is **12th → 17th**, not a move from the 14th when the proposal began. A preview lasts at most five minutes.
2. **Submit**. After confirmation, call `resources.submit({ sessionId, previewRef })`. The server has bound the target and arguments. The client does not send the patch again. Reusing a registered preview retrieves its action.
3. **Approve**. On `needs_approval`, an authorized reviewer decides through `approval.resolve`. After approval, call `resources.resume({ sessionId, actionId, approvalId })`. Another action's approval cannot substitute. A timed-out high-risk tool approval cannot release the operation.
4. **Dispatch**. The runtime reserves the target, records a ChangeSet and checks the original value, identity, permissions and dependencies again after the final dry run. Translating a label does not block submission. Changing a date to text, moving the target out of scope or changing the old value invalidates the preview.

Without conditional writes upstream, another change can still occur between the last check and the external write. A single-record submission offers neither an atomic multi-record commit nor cross-system rollback.

## Late and missing receipts

After confirming the 17th, the user changes the date to the 19th in flight. A success receipt advances the confirmed baseline to the 17th and preserves the draft on the 19th. Undoing the later edit returns to the 17th. Action status, view invalidation and a bounded summary for the next model turn remain separate. Old snapshots stay intact.

| State                            | Recovery                                                                                                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `in_flight`                      | Inspect the original action with `resources.status`. Do not dispatch another write.                                                                                                       |
| `conflict` or `frozen: true`     | Read the source again and prepare a new preview. A frozen draft is only available for comparison while read access remains.                                                               |
| `applied` but detail read failed | Call `resources.refresh` to reread, not rewrite.                                                                                                                                          |
| `unknown`                        | The system might have written the change. Keep the target reserved. Never retry automatically. An authorized operator must verify evidence before settling via `changeset.settleUnknown`. |

Finding the 17th at the source does not prove this request wrote it. A new session cannot bypass an unknown outcome. Execution evidence persists across restarts. In-memory drafts, proposals and unfinished workspace authorizations are not recoverable sessions. See [Testing & formal verification](/en/verification).
