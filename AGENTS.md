# Repository Guidelines

## Architecture & Boundaries

`coco` is a minimal Pi-first personal agent monorepo with two apps (`apps/server` and `apps/web`) and no separate contract package.

- **Pi is the agent infrastructure**: reuse `@earendil-works/pi-coding-agent` (`ModelRuntime`, `SessionManager`, `DefaultResourceLoader`, `createAgentSession`, extensions, `prompt/steer/followUp/abort/setModel`). Do not reimplement agent loops, model registries, or session storage.
- **Boundary rule** (enforced by `pnpm check:boundaries`):
  - `apps/web` may only reference `apps/server` via `import type` / type-only re-exports targeting `apps/server/src/rpc/router`.
  - `apps/web` must not import Node built-ins (`node:*`), Hono, `@orpc/server`, or `@earendil-works/*`.
  - `apps/server` must not import from `apps/web`.
- **OpenUI seams**: keep backend text streaming and JSONL storage raw (no stripping/escaping fenced blocks). Keep client rendering behind `splitter.ts` + `BlockRegistry.tsx` and route UI events through `apps/web/src/lib/actions.ts`.

## Security Baseline

- Strip `COCO_ACCESS_TOKEN` and all LLM provider API keys from `process.env` during startup (`apps/server/src/config.ts` fed by `varlock` via `apps/server/src/env.server.ts`) and register keys via `modelRuntime.setRuntimeApiKey(...)` so `bash` child processes never inherit secrets.
- Environment schema lives in `apps/server/.env.schema` (`pnpm env:generate` generates gitignored `apps/server/src/env.ts`).
- Container files live under `container/` (`container/Dockerfile`, `container/compose.yml`) targeting Podman.
- High-risk tool calls are intercepted by `apps/server/src/approval.ts` with mandatory timeout auto-denial.

## UI & GenUI Conventions

- **Panel toggle icons**: use `SquarePaddingLeft` for left sidebar collapse/expand and `SquarePaddingRight` for right inspector open/close (`lucide-react`); do not reintroduce `PanelLeftOpen/Close` or `PanelRightOpen/Close`.
- **OpenUI Lang prompts**: arguments are strictly positional (no `name=value` named args or single `{...}` object wrapper; pass `null` to skip optional slots). Keep `apps/server/src/genui/catalog.ts` and `apps/web/src/genui/library.tsx` in sync (`scripts/check-openui-catalog.test.ts`).
- **Draft sessions**: hide unsent empty sessions (`messageCount === 0 && status === "idle"`) from sidebar lists and `CommandSearchDialog` via `hasStartedSession`.

## Verification

Before committing or opening a PR, run:

```bash
pnpm check
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
```

## Commits

Use Conventional Commits validated by `cog.toml` / `lefthook.yml`.
