# Static & dynamic resources

**An operation describes what Coco can do. A resource describes the records in a query, their fields and the actions available on them.** For a greeting button, stop at [Operations & app views](/en/plugins). Declare a resource when users need to revisit a record, compare values or propose changes.

This page is for plugin and host developers. Examples use `@coco/plugin-sdk/runtime` and `AppRouterClient.resources` from the current source tree. Workspace RPCs exist, but there is no general desktop editor yet. Older hosts skip the optional `?.` declarations. Check your target version.

## Code owns the fields: declare a static resource

In [Hello Notes](https://github.com/ShawnDen-coder/Coco/tree/master/examples/plugin-hello/src), `OP_LIST_NOTES` returns `{ notes: [...] }`. You can add the following declaration inside that plugin's `declare(builder)`. The example does not register this resource by default.

```ts
builder.resource?.({
  version: 1,
  key: "note",
  label: "Notes",
  titleField: "text",
  fields: { text: { type: "text", label: "Note" } },
  queries: { list: { operationId: OP_LIST_NOTES, rowsKey: "notes" } },
});
```

`rowsKey` identifies the own property that contains the record array. Omit it for a top-level array. This example displays text without a binding or detail query. A row position cannot act as an edit target. The host can inspect static declarations with `resources.list` and query using `resources.query({ sessionId, operationId: OP_LIST_NOTES, params: {} })`.

To bind static records, supply both `binding` and the same plugin's read-only `queries.get`. The plugin supplies a stable string ID, source and entity type. The runtime checks the details. Even a bound row cannot submit changes without explicit `actions`.

## Administrators own the fields: declare a dynamic provider

If administrators can add entities, rename columns or change field types, let the adapter translate the native schema at read time. The adapter must implement `activeSourceFor` and `readRecords` in this fragment. For a complete offline example, see `dynamic()` in `packages/runtime/tests/resource-schema.test.ts`.

```ts
builder.resourceProvider?.({
  version: 1,
  key: "records",
  system: "items",
  source: (actor) => activeSourceFor(actor),
  read: readRecords,
  modelFields: { Item: ["title", "dueDate"] },
});
```

`source` resolves the current authorized `connectionRef`, `connectionRevision` and `scope` for the actual caller. Return `null` when disconnected. Advance the revision when the connection or authorization changes. Never put credentials in references or treat a project parameter from the model as authorization.

`read` is a private read-only operation. Handle four values of `ResourceRead.kind`:

| Request    | Adapter result                 | What to check                                                                                               |
| ---------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `discover` | `{ entities, complete: true }` | List only discoverable entities in scope. Preserve API names and stable identities.                         |
| `describe` | `{ schema, complete: true }`   | Return a title field and readable fields. Finish upstream pagination before declaring a complete directory. |
| `list`     | `{ rows, hasMore }`            | Use the requested columns, offset and limit. Return `null` for an unknown next page.                        |
| `get`      | `{ row }`                      | Read the actual record again. Verify `type`, `scope` and string `id`. Put fields in `values`.               |

Return these objects in the successful operation's `data`. An `identity` tracks stable identity and semantic generation, independently of the display label. Translation alone should not change it. Replacing a field under its old name must be detectable. Stay read-only without that evidence. The host reserves `cocoRecordId`.

## Select two columns from the directory

An app view can mount the host's read-only browser with `props.renderResources?.("project")`. Pass the plugin's provider key, not a project ID. The optional second argument, `ResourceTableOptions`, configures scope selection and an initial type. Its `bindScope` callback must verify scope on the server. The host binds the owner and session. The provider still checks project access on the server. Hide this entry on older hosts without the optional callback. See `packages/plugin-shotgrid/src/server/resources.ts` and `packages/plugin-shotgrid/src/web.tsx`.

This is **host-side** code. A trusted RPC client provides `resources`, and the active session supplies `sessionId`. Web plugins do not receive this client directly. Call `resources.providers({ sessionId })` to find connected providers. This example uses names from the offline fixture.

```ts
const types = await resources.discover({
  sessionId,
  owner: "example.dynamic",
  provider: "records",
  query: "Item",
});
const item = types.matches.find((t) => t.key === "Item");
if (!item) throw new Error("Item not found on this page");
const schema = await resources.describe({
  sessionId,
  typeRef: item.typeRef,
  query: "dueDate",
  refresh: true,
});
const date = schema.matches.find((f) => f.key === "dueDate");
if (date?.field.type !== "date") throw new Error("Check the field mapping");
const result = await resources.query({
  sessionId,
  schemaRef: schema.schemaRef,
  fields: ["title", date.key],
});
const page = await resources.readPage({ sessionId, dataRef: result.dataRef });
```

- `typeRef` identifies an entity in scope. `schemaRef` pins the field description for a query. References expire, cannot cross sessions and cannot be mixed with the legacy `operationId + params` input.
- Directory pages hold up to eight items. Check `nextOffset` before declaring a match absent. A query fetches 20 rows by default and up to 100. The host reads up to 20 rows at a time. `page.hasMore` concerns the local snapshot; `result.sourceHasMore` concerns the remote source.
- Use `resources.readPage` for dynamic `dataRef` values, never the ordinary `dataRef.getPage`. Dynamic snapshots live in memory for up to 15 minutes with a 1 MiB limit. Refreshing fields does not add columns to old results.
- On `SCHEMA_CHANGED`, review the mapping and query again. `SCHEMA_UNAVAILABLE` means Coco could not establish a trusted description. Never fall back to all projects or all fields.

## Set separate limits for display, model use and writes

A user might need assignees, the model might need only titles and dates, and a reschedule action might write only the date. Configure each purpose separately:

1. **User**: return only readable fields. Use `ResourceField` for text, dates, numbers, booleans, enums, durations, people and references. Preserve dates as `YYYY-MM-DD`. Separate enum values from labels. Do not infer duration units.
2. **Model**: `modelFields` sets a static ceiling. Each field must also have `shareable: true`. Proposals further restrict it through `proposalFields`. A separate ordinary tool that returns the same raw data has its own outbound path.
3. **Writes**: declare one explicit single-record action. Check identity and type in `accepts(schema)`. Require writable `inputs` and include all inputs and related constraints in `dependsOn`. Setting `writable: true` alone does not create an update action.

The offline test reads only title and date from 202 columns. The schema cache lasts 30 seconds. References last up to five minutes. A new column requires a refreshed description and another query. If a date field becomes text, an old approval cannot be reused even when the value looks identical. Continue to [Drafts, approvals & recovery](/en/execution).
