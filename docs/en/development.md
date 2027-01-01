# Development & packaging

Just want to use Coco? [Download the desktop app](/en/deployment). Run the maintainer commands below from the repository root.

## Start a development build

Use Node.js 24 as specified by `.node-version` and pnpm 10.30.3. Set `DATA_DIR` to a dedicated directory in your terminal first. Avoid loading everyday sessions, plugin state and scheduled tasks. In PowerShell, use `$env:DATA_DIR = Join-Path $HOME "Coco-Dev"`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` compiles the runtime and plugins, then launches Electron and the UI development server. That server does not expose a business API. [Choose a model](/en/providers) on first launch. To check only a plugin contract, skip launching the app and run the [example test](/en/plugins).

## Find the right module

| What are you changing?              | Start here                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Windows, ports, credentials         | `apps/desktop/main/`, `preload/` and `runtime/`. Keep keys in Main and port binding in the adapter.                      |
| Chat results, buttons, plugin pages | Under `apps/desktop/renderer/`, see `renderers/`, `lib/actions.ts` and `plugins/`.                                       |
| Model requests and resource logic   | Under `packages/runtime/src/`, see `bridge/`, `domain/` and `rpc/`. Separate use cases, pure rules and storage.          |
| Shared contracts                    | `packages/plugin-sdk`, `packages/app-protocol` and `packages/openui-catalog`. Check both plugins and host after changes. |

When adding an OpenUI component, update the catalog and `apps/desktop/renderer/genui/library.tsx` together. Pass arguments by position, using `null` for skipped slots. Do not rewrite raw stored messages for rendering.

## Database migrations

Define tables by domain in `packages/runtime/src/domain/storage/schema/`. Export new modules from `index.ts`. Infer storage types with Drizzle’s `$inferSelect` and `$inferInsert`. Close any app using the same directory and point `DATA_DIR` to a dedicated test profile before running:

```sh
pnpm db:generate --name=describe_change
pnpm db:check
pnpm db:migrate
```

Review and commit new SQL and snapshots under `packages/runtime/drizzle/` together. Never edit published migrations. `db:check` checks migration history and detects schema changes without a migration. `db:migrate` uses the desktop startup migrator and defaults to `packages/runtime/.data/` when `DATA_DIR` is unset. Do not use `push` on a user database.

Coco backs up an existing database before upgrading. It converts legacy migration records once and lets Drizzle apply only the pending migrations. If an upgrade fails, keep the backup and diagnostics. Do not delete migration records.

## Hot reload plugins

`pnpm dev` already watches plugin source. Use `pnpm plugin:watch` on its own for plugin-only work. Do not run two watchers.

1. Enable the plugin under Settings → Extensions. Enabling an available catalog entry for the first time installs it. Development builds load the trusted `packages/plugin-*/` workspace copy for an installed, enabled plugin of the same name.
2. Save TS, TSX, contracts or manifests in `src/`. Successful compilation and static checks replace `dist/`. UI-only changes do not restart the backend. Legacy JavaScript plugins watch their original directory.
3. If nothing changes, check the terminal. Failed compilation or static validation preserves the previous output. Restart development after adding a plugin directory. Reinstall the plugin and restart after changing skills.

Hot reload leaves the installed copy and lockfile intact but still uses the active data directory for persistent state. The MCP and hooks example compiles `src/hook-guard.mts` to `dist/hook-guard.mjs` and copies `hooks.json`, `mcp.json` and skills. Reference compiled filenames in configuration.

## Build and check a package

| Command                              | Output or check                                                |
| ------------------------------------ | -------------------------------------------------------------- |
| `pnpm build && pnpm start`           | Run the compiled desktop app.                                  |
| `pnpm build && pnpm test:plugin-dev` | Exercise plugin reload in a temporary directory.               |
| `pnpm package`                       | Create an unpacked app for the current platform in `release/`. |
| `pnpm dist`                          | Build the current platform's installer.                        |

A successful build does not establish signing, notarization or installation on a target system. Release environments need valid `CSC_LINK` or `WIN_CSC_LINK` credentials and separate Apple notarization settings. See [Testing & formal verification](/en/verification).

## Preview the documentation

```sh
pnpm docs:dev
```

Open the local address printed in the terminal, keeping the `/Coco/` prefix. Page pairs live under `docs/` and `docs/en/`. Navigation comes from `docs/pages.mjs`. Run `pnpm docs:check` for bilingual structure, then `pnpm docs:build` to generate and check the static site. Use `pnpm docs:preview` to preview the build.

## Design decisions and research

These repository links preserve the rationale at the time. Earlier proposals do not override the SDK, routes and tests in your version. Read unmerged designs in `docs/rfc/` in your checkout.

- **Foundation and plugins**: [0001 Foundation](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0001-domain-ade-p0-foundation.md), [0002 Plugin packages](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0002-plugin-package-contract.md), [CLI and display contract](https://github.com/ShawnDen-coder/Coco/blob/master/docs/agent-cli-contract.md).
- **Models and interaction**: [0003 Providers](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0003-ai-providers.md), [0004 App links](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0004-open-view.md), [0005 Capability discovery](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0005-capability-discovery.md).
- **From tables to resources**: [0006 Discussion](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0006-table-actions.md), [0007 Resource workspaces](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0007-resource-workspace.md) and `0008-resource-evolution.md` on dynamic fields and model context in the [RFC directory](https://github.com/ShawnDen-coder/Coco/tree/master/docs/rfc).
- **Experiments**: the [research directory](https://github.com/ShawnDen-coder/Coco/tree/master/docs/research) covers table actions, app view handoff and earlier experiments. `resource-schema-evolution.md` records a v0.7.0 baseline, not current acceptance criteria.
