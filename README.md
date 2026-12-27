# Coco

Single-container personal AI agent built on **`@earendil-works/pi-coding-agent`**, **Hono**, **oRPC**, **React 19**, **Tailwind CSS v4**, and **varlock**.

## Architecture

- `apps/server`: thin Web layer over a single persistent Pi `AgentSession` (`seq` ring buffer for SSE reconnects, `tool_call` approval hook with timeout, single-token Cookie/Bearer auth, `/api/upload`, static hosting for `apps/web/dist`). Environment schema lives in `apps/server/.env.schema`.
- `apps/web`: pure Web client consuming `AppRouterClient` via `import type` (no `packages/contract`), with OpenUI-ready seams (`splitter.ts`, `BlockRegistry.tsx`, `ToolCardRegistry.tsx`, three-layer `ActionDispatcher`).
- `container/`: Podman container definitions (`Dockerfile`, `compose.yml`).
- Runtime data lives under `DATA_DIR` (default `./.data`, `/data` in container): `brain/` (`AGENTS.md`, `MEMORY.md`, `.pi/sessions/`, `.pi/skills/`), `workspaces/` (`inbox/`, `artifacts/`, `repos/`), and `tools/bin/`.

## Quick Start

```bash
cp .env.example apps/server/.env
# Set COCO_ACCESS_TOKEN and at least one LLM provider API key (e.g. ANTHROPIC_API_KEY)
pnpm install
pnpm build
pnpm --filter @coco/server start
```

Open `http://localhost:3000`. For development with hot reload, run `pnpm dev`.

## Scripts

| Command                 | Description                                                                                                         |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `pnpm dev`              | Run server and web dev servers in parallel                                                                          |
| `pnpm build`            | Build `apps/web` (`dist/`) and `apps/server` (`dist/`)                                                              |
| `pnpm typecheck`        | Run TypeScript checks across workspace apps                                                                         |
| `pnpm check`            | Run Biome lint and format check                                                                                     |
| `pnpm format`           | Auto-format and lint-fix with Biome                                                                                 |
| `pnpm check:boundaries` | Enforce AST import boundaries between `apps/web` and `apps/server`                                                  |
| `pnpm env:generate`     | Generate TypeScript types from `apps/server/.env.schema` via `varlock`                                              |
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
