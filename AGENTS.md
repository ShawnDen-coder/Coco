# Repository Guidelines

## Architecture & Boundaries

`coco` is a minimal Pi-first personal agent monorepo with one Electron app (`apps/desktop`), an embedded utility-process runtime (`packages/runtime`) and no independent HTTP service.

- **Pi is the agent infrastructure**: reuse `@earendil-works/pi-coding-agent` (`ModelRuntime`, `SessionManager`, `DefaultResourceLoader`, `createAgentSession`, extensions, `prompt/steer/followUp/abort/setModel`). Do not reimplement agent loops, model registries, or session storage.
- **Boundary rule** (enforced by `pnpm check:boundaries`):
  - Renderer may only type-import `@coco/runtime/rpc`. No Node, Electron, server, Pi, or private cross-package imports.
  - Main owns windows, the resource protocol and credentials. Preload exposes a narrow API. Only the utility adapter binds the runtime router to oRPC MessagePort.
  - Packages may not depend on apps. Keep the runtime independent of Electron and React.
- **OpenUI seams**: keep backend text streaming and JSONL storage raw (no stripping/escaping fenced blocks). Keep client rendering behind `splitter.ts` + `BlockRegistry.tsx` and route UI events through `apps/desktop/renderer/lib/actions.ts`.

## Security Baseline

- Strip `COCO_ACCESS_TOKEN` and all LLM provider API keys from `process.env` during startup (`packages/runtime/src/config.ts` before forking the utility process) and register keys via `modelRuntime.setRuntimeApiKey(...)` so `bash` child processes never inherit secrets.
- Use Electron safeStorage for persisted keys. Never expose saved keys, raw IPC or arbitrary filesystem access to Renderer. Keep sandbox and context isolation enabled.
- High-risk tool calls are intercepted by `packages/runtime/src/approval.ts` with mandatory timeout auto-denial.

## UI & GenUI Conventions

- **Project design skills**: for desktop and plugin UI changes, read the relevant `.agents/skills/<name>/SKILL.md` before editing. Use `ia` and `layout` for flow and placement, `typography` and `wording` for text, `controls` and `motion` for interaction, and `empty-states` for setup, loading and recovery. See `.agents/skills/README.md` for provenance. Use `code-review` for requested code reviews.
- **One Coco experience**: show query results in the answer, reuse host components and design tokens, and keep credentials in Settings. Check narrow and regular layouts, keyboard focus, loading, empty and error states. Do not create a plugin-specific shell for a table.

- **Panel toggle icons**: use `SquarePaddingLeft` for left sidebar collapse/expand and `SquarePaddingRight` for right inspector open/close (`lucide-react`); do not reintroduce `PanelLeftOpen/Close` or `PanelRightOpen/Close`.
- **OpenUI Lang prompts**: arguments are strictly positional (no `name=value` named args or single `{...}` object wrapper; pass `null` to skip optional slots). Keep `packages/openui-catalog` and `apps/desktop/renderer/genui/library.tsx` in sync (`scripts/check-openui-catalog.test.ts`).
- **Draft sessions**: hide unsent empty sessions (`messageCount === 0 && status === "idle"`) from sidebar lists and `CommandSearchDialog` via `hasStartedSession`.

## Database migrations

- Maintain Drizzle schemas by domain in `packages/runtime/src/domain/storage/schema/` and export from `index.ts`. Generate with `pnpm db:generate --name=...`. Review and commit SQL and snapshot together. Do not edit published migrations, extend the legacy journal map or run `push` on user data.
- Use `pnpm db:migrate` with an isolated `DATA_DIR` to exercise the desktop migration path. Keep Pi session JSONL authoritative.

## Verification

Before committing or opening a PR, run:

```bash
pnpm check
pnpm check:boundaries
pnpm db:check
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
```

## Commits

Use Conventional Commits validated by `cog.toml` / `lefthook.yml`.
