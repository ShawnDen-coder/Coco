# Operations & app views

Start with a read-only operation if a question and answer are enough. Add an app view when users need to filter repeatedly, fill in a form or switch records. Both paths can call the same operation and share one set of server-side input rules.

## Run Typed Hello

[Set up the source tree](/en/development), then run these commands from the repository root. This test needs neither a model key nor a business account.

```sh
pnpm plugin:build
pnpm plugin:check examples/plugin-hello-ts/dist
node --test examples/plugin-hello-ts/tests/plugin.test.mjs
```

The last command loads both compiled entry points. It rejects a blank name, normalizes `" Ada "` to `"Ada"` and expects `Hello, Ada!`. A minimal host substitute checks view registration without starting Electron.

To try it on desktop, start a development build with a separate data directory. Under Settings → Extensions, install and enable `examples/plugin-hello-ts/dist/` from the local directory picker. Ask Coco to open Typed Hello, follow the app link and select **Say hello**. The button passes `Coco`, so the view should show `Hello, Coco!`.

## Trace the button to its operation

Open `web.tsx` in the [example source](https://github.com/ShawnDen-coder/Coco/tree/master/examples/plugin-hello-ts/src). The button calls:

```ts
const result = await invokeOperation(greet, { name: "Coco" });
```

| File          | What the example does                                | What to check in your plugin                                                                              |
| ------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `plugin.json` | Declares `example.typed-hello` and both entry points | Match names and versions across the manifest and both facets. Point paths at shipped JS.                  |
| `contract.ts` | Defines `greet`, `GreetingInput` and `Greeting`      | Share operation IDs and types, never credentials or server logic.                                         |
| `server.ts`   | Registers a read using `builder.operation`           | Describe arguments with `parameterSchema`. Reject invalid inputs at runtime with `inputSchema.safeParse`. |
| `web.tsx`     | Registers the `hello` view using `builder.appView`   | Type calls with `TypedRendererPluginHost`. Use the host's React instance and `invokeOperation`.           |

The host combines the plugin name and view ID into `coco://ui/plugins/example.typed-hello/hello`. When you follow it in Coco, the host checks the route, owner and parameters again. A link can navigate but cannot authorize an operation. Views can open as dialogs, panels or workspaces. Use `presentation: "inline"` to expand a view under the original answer on click. Replaying history does not open it.

## Choose an extension point

| What do you need?                                    | Interface and example                                                                                                                                                                                                 |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Help the model find a plugin                         | Describe use cases and limits in `extensions.com.coco.desktop.discovery`. See [Weather](https://github.com/ShawnDen-coder/Coco/tree/master/packages/plugin-weather/src).                                              |
| Reuse an existing tool service                       | Connect it through the Model Context Protocol (MCP). Skills give instructions; hooks handle lifecycle events. See [MCP and hooks](https://github.com/ShawnDen-coder/Coco/tree/master/examples/plugin-mcp-hooks-demo). |
| Show results in a reply                              | Return structured data and display hints. Intermediate tables stay inside tool calls. An OpenUI `DataTable` can reference an ordinary snapshot in the final answer.                                                   |
| Provide a page and connection settings               | Use an app view for work and a settings card for connections. See [ShotGrid](https://github.com/ShawnDen-coder/Coco/tree/master/packages/plugin-shotgrid/src).                                                        |
| Work with verified records, drafts or dynamic fields | Follow [Static & dynamic resources](/en/resources). Do not derive write targets from row numbers, app links or model-generated IDs.                                                                                   |

Plugins know how to reach specific systems. The host checks capability ownership, invocation policy and approvals. Separate processes do not isolate malicious plugins. Install trusted code only. Ordinary tool previews may enter model requests, so remove unnecessary fields before returning data. For sensitive actions, read [Drafts, approvals & recovery](/en/execution).

Declare durations in minutes. For example, `columnFormats: { effort: { type: "duration", minutesPerWorkday: 360 } }` displays 720 minutes as two workdays. Omit the conversion factor to display minutes. Labels do not trigger conversions. Historical `workMinutes` snapshots still use 480 minutes per day. Use `scopeName` to label the scope selector.

The runtime allows no plugin commands or outbound URLs by default. The desktop distribution allows the ShotGrid command and Open-Meteo URLs. Set `COCO_PLUGIN_ALLOWED_COMMANDS` or `COCO_PLUGIN_ALLOWED_URLS` to replace the corresponding list. Separate entries with commas. An empty string denies all entries. Plugin declarations cannot grant permissions.

## Create your own plugin directory

1. Copy `examples/plugin-hello-ts/` to `packages/plugin-<name>/` without `dist/` or `node_modules/`. Update the package name, manifest, shared identity and test expectations.
2. Register the directory in `pnpm-workspace.yaml` and run `pnpm install`. Add a successful call and an invalid-input case.
3. Run `pnpm typecheck` and `pnpm plugin:test`. The latter rebuilds plugins. Run `pnpm plugin:check` with the path to your new `dist/` as well.
4. Distribute only `dist/`. Keep the native ESM files, manifest and assets. Do not bundle React, a TypeScript compiler, keys or local data. Existing JavaScript plugins can keep their original directories.

For changes during development, see [Development & hot reload](/en/development).
