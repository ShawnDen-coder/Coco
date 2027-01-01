# Architecture & boundaries

Coco is one Electron desktop app. Users describe work in chat, Pi coordinates model calls and plugins connect to external systems. **A query can end with an answer or return records for further work.** Both paths use the same plugins and execution policies, but they require different evidence.

“Which hour has the lowest chance of rain?” needs a forecast. Moving “this item's” due date to the 17th also requires a connection, project and record identity, plus a check that the value still matches at confirmation. The resource protocol supports this second kind of task.

## Four responsibilities

![The interaction layer uses host APIs for agent, resource, execution and plugin capabilities. A general resource editor is not connected yet.](../diagrams/cores.svg)

These are responsibilities, not four services. A request need not use every module.

| Core      | Question                                                        | Source entry points                                                                                                       |
| --------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Agent     | Which model, tools and context does this session need?          | `bridge/session-runtime.ts` uses Pi's `ModelRuntime`, `SessionManager`, `DefaultResourceLoader` and `createAgentSession`. |
| Resource  | Which record did the user select? Which values are still valid? | `domain/resources.ts` composes registration, sources, field rules, drafts and workspaces.                                 |
| Execution | Who confirmed which change? Did the external system perform it? | `domain/ui-action-execution.ts`, `approvals.ts` and `changesets.ts` handle execution, audit and recovery.                 |
| Plugin    | How does the target system read, write and display its data?    | `domain/plugin-loader.ts` manages server registration and cleanup. The desktop host manages view modules.                 |

Runtime paths above are relative to `packages/runtime/src/`. Start with `runtime.ts` and `rpc/router.ts`. Business semantics belong to plugins. Two systems that both call something a “task” need not share an entity type, state machine or rescheduling policy.

## From the window to Pi

![Main gives each side a port. The renderer uses oRPC to talk directly to the runtime in the utility process.](../diagrams/desktop.svg)

1. **Main** manages windows, the single-instance lock, credentials and app assets. Production loads `coco://app/index.html`. Vite serves UI assets in development. There is no separate HTTP application service.
2. **Preload** exposes limited window controls, directory selection and a port bridge. Main checks the sending window, top frame and URL before transferring ports. The renderer uses sandboxing and context isolation with Node integration disabled.
3. **Renderer** uses a local MessagePort through `renderer/lib/orpc.ts`. Inside the utility process, `apps/desktop/runtime` binds the port to the oRPC router. Main does not relay each chat message.
4. **Runtime** owns sessions, execution state and plugins. A window reload reconnects the port. `serverEpoch` distinguishes runtime generations and `seq` orders events. The client buffers updates while awaiting a snapshot and resynchronizes on gaps.

Local transport does not mean local inference. Models, plugins and external commands may use the network. See [Models & keys](/en/providers) for what can leave the machine.

## How a reply becomes an interface

Weather illustrates the first three steps. The final step uses the inline ShotGrid project table as an example.

1. **Discover**. The host collects read operations, MCP tools, skills and views supported by the current client. It exposes up to eight plugin reads and eight MCP tools directly by default. `capability_search` returns up to eight matches per page. Discovery is not authorization.
2. **Read**. The plugin validates arguments and queries the source. Ordinary structured results can become `dataRef` snapshots. The model gets a summary and preview. Expanding a tool card can load the data. Weather can reuse a forecast within the turn rather than query separately for the answer and card.
3. **Present**. Pi streams and JSONL history retain raw text. The renderer's `splitter.ts` segments it and `BlockRegistry.tsx` selects renderers. OpenUI composes this reply using component signatures and examples from `@coco/openui-catalog`.
4. **Navigate**. `renderer/lib/actions.ts` dispatches Markdown and OpenUI actions. `@coco/app-protocol` validates `coco://ui/` routes. A registered view opens on user activation. Replaying history neither navigates nor writes.

Views and operations register separately. Disabling a plugin removes its capabilities and routes. Old links can no longer open that view. `server.js` runs in the runtime, `web.js` in the renderer. Separate processes do not sandbox malicious plugins.

## Why a resource protocol?

OpenUI determines how to present an answer. App Protocol selects a destination. **Resource-driven UI lets different presentations refer to the same records with verified origins.** A table is one such presentation. Copying a preview to another table cannot transfer identity, field access or approval.

| Stage       | What the runtime keeps or checks                                                                                                                                                  |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Register    | `ResourceRegistry` checks owners and private operation collisions. `ResourceProvider` supplies dynamic metadata and reads.                                                        |
| Describe    | `ResourceSchemas` isolates caches by provider instance, connection and revision, caller permissions, session, scope and entity. Only complete directories can establish deletion. |
| Query       | `ResourceCatalog` pins source and snapshot, then checks session, identity and fields. Each temporary `rowRef` is meaningful only in context.                                      |
| Collaborate | `ResourceWorkspace` owns drafts and proposals. History and three-way comparison in `resource-draft.ts` need no network, plugins or database.                                      |
| Dispatch    | `ResourceExecution` binds a preview to a request and reuses UI Action, Approval and ChangeSet. Private writes are not general tools.                                              |

The reader may be `coco-agent` and the operator `local-user`. Opening records requires a fresh permission check. A general editor and shared drafts across views still need desktop integration. See [Resources](/en/resources) and [the rescheduling sequence](/en/execution).

## How much data reaches the model?

Only providers that explicitly declare model-readable fields need `resource_read`. The model finds a provider and entity, then requests fields, enum options and rows as needed. The host does not generate one tool per entity.

| Content                            | Limit                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------ |
| Directory search                   | Up to eight items per page, reduced to fit 2,000 serialized bytes        |
| Record preview                     | Up to five rows, dropping whole rows to fit 4,000 bytes                  |
| One proposal                       | Up to 20 items, with separate 8 KiB limits for projection and candidates |
| New resource tool results per turn | 16 KiB; repeated results can use references                              |

These are serialized UTF-8 bytes, not a cap on the whole request, tokens or cost. Pi's `context` hook shortens prior resource results for subsequent requests while retaining call pairs and the original JSONL. Ordinary tools and `cli_call` do not inherit these projection limits.

## Before changing a boundary

The renderer may only import types from `@coco/runtime/rpc`. It cannot depend directly on Node, Electron, Pi or server implementations. The runtime does not depend on Electron or React. Shared packages cannot import apps. Run `pnpm check:boundaries` to check these constraints.

[Development & packaging](/en/development) lists code entry points and design records. [Testing & formal verification](/en/verification) explains what unit tests, offline replay, desktop smoke tests and model checks can establish.
