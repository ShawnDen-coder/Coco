# Coco

Single-container personal AI agent built on **`@earendil-works/pi-coding-agent`**, **Hono**, **oRPC**, **React 19**, **Tailwind CSS v4**, and **varlock**.

## Architecture

- `apps/server`: Pi-first multi-session Web facade (`bridge/` with monotonic `seq` ring buffer & queue lock, `approval.ts` tool guard with timeout, `domain/` SQLite WAL + Drizzle ORM kernel for auth/approvals/grants/changesets/datasets/scheduler/extensions/plugins/ui-actions, `connectors/cli-connector.ts`, local/team-header auth, streaming-limited `/api/upload`, static hosting for `apps/web/dist`). Environment schema lives in `apps/server/.env.schema`.
- `apps/web`: React 19 + Tailwind CSS v4 client + Electron desktop shell (`electron/`), consuming `AppRouterClient` via `import type` (no `packages/contract`), with OpenUI seams (`splitter.ts`, `BlockRegistry.tsx`, `ToolCardRegistry.tsx`, `OpenUIBlock.tsx`, three-layer `ActionDispatcher`), built-in panels (`SchedulesPanel`, `DatasetsPanel`, `GovernancePanel`, `ExtensionsPanel`), and dynamic web plugin loader (`src/plugins/`).
- `container/`: Podman container definitions (`Dockerfile`, `compose.yml`).
- `verification/`: Lean 4 & TLA+ formal models for concurrency/safety invariants.
- Runtime data lives under `DATA_DIR` (default `./.data`, `/data` in container): `coco.sqlite`, `brain/` (`AGENTS.md`, `MEMORY.md`, `.pi/sessions/`, `.pi/skills/`), `workspaces/` (`inbox/`, `artifacts/`, `repos/`), `plugins/`, `plugins.lock.json`, `snapshots/`, `backups/`, `secrets/`, and `tools/bin/`.

## Quick Start

```bash
cp .env.example apps/server/.env
# Set COCO_ACCESS_TOKEN (required in production) and DEEPSEEK_API_KEY
pnpm install
pnpm build
pnpm --filter @coco/server start
```

Open `http://localhost:3000`. For Electron desktop development run `pnpm dev` (`pnpm dev:electron`); for standalone server/web dev servers run `pnpm dev:server` and `pnpm dev:web`.

## Scripts

| Command                 | Description                                                                                                         |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `pnpm dev`              | Launch Electron desktop dev shell (`pnpm --filter @coco/web dev:electron`)                                          |
| `pnpm dev:server`       | Run `@coco/server` dev server with hot reload                                                                       |
| `pnpm dev:web`          | Run `@coco/web` Vite dev server                                                                                     |
| `pnpm build`            | Build `apps/web` (`dist/` + `dist-electron/`) and `apps/server` (`dist/`)                                           |
| `pnpm typecheck`        | Run TypeScript checks across workspace apps                                                                         |
| `pnpm check`            | Run Biome lint and format check                                                                                     |
| `pnpm format`           | Auto-format and lint-fix with Biome                                                                                 |
| `pnpm check:boundaries` | Enforce AST import boundaries and cycle checks across `web`, `electron`, `server`, `domain`, and `types`            |
| `pnpm env:generate`     | Generate TypeScript types from `apps/server/.env.schema` via `varlock`                                              |
| `pnpm plugin:check`     | Validate a plugin package directory                                                                                 |
| `pnpm plugin:lock`      | Manage locked plugins in `plugins.lock.json`                                                                        |
| `pnpm test`             | Run Vitest unit tests (`server`, `web`, `scripts`)                                                                  |
| `pnpm smoke`            | Boot built server against a temp `DATA_DIR` and verify varlock loading, auth, cookie, model list, select, and reset |
| `pnpm podman:build`     | Build container image with `podman compose -f container/compose.yml`                                                |
| `pnpm podman:up`        | Start Coco container in background with health wait                                                                 |
| `pnpm podman:down`      | Stop and remove Coco container                                                                                      |
| `pnpm podman:logs`      | Follow container logs                                                                                               |
| `pnpm hooks:install`    | Install `lefthook` git hooks (`pre-commit` and `commit-msg`)                                                        |
| `pnpm check:commits`    | Validate commit history with `cog check`                                                                            |

## Podman

```bash
# Configure apps/server/.env first (based on apps/server/.env.schema)
pnpm podman:build
pnpm podman:up
pnpm podman:logs
```
