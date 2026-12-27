# Architecture

Coco follows a **Pi-first, two-app** layout (`apps/server` and `apps/web`) with no separate contract package.

## Key Modules

- **`apps/server`**:
  - `src/index.ts`: startup wiring, `varlock` loading, directory layout, graceful shutdown
  - `src/config.ts`: pure config validation and secret stripping from `process.env`
  - `src/errors.ts`: transport-agnostic `AppError` and `toErrorMessage()`, mapped to oRPC errors at the router edge
  - `src/auth.ts`: `AUTH_COOKIE_NAME`, constant-time `safeEqual()`, and `isRequestAuthenticated()`
  - `src/messages.ts`: filename sanitization, `ui_action` marker helpers, and transcript normalization
  - `src/event-stream.ts`: generic monotonic-`seq` `EventStream<T>` with bounded ring buffer
  - `src/approval.ts`: Pi `tool_call` high-risk approval extension with mandatory timeout
  - `src/providers.ts`: thin wrapper over `ModelRuntime` for OAuth login and in-memory API keys
  - `src/bridge.ts`: thin facade over a single persistent Pi `AgentSession`
- **`apps/web`**:
  - `src/lib/orpc.ts`: `import type` client consuming `apps/server/src/rpc/router`
  - `src/hooks/coco-state.ts` & `useCoco.ts`: pure reducer + reconnecting SSE stream
  - `src/renderers/`: `splitter.ts`, `BlockRegistry.tsx`, and `ToolCardRegistry.tsx`
  - `src/lib/actions.ts`: three-layer `ActionDispatcher` (`local` / `rpc` / `agent`)

## Boundaries (`pnpm check:boundaries`)

- `apps/web` may only use `import type` referencing `apps/server/src/rpc/router`
- `apps/web` must not import `node:*`, `hono`, `@orpc/server`, or `@earendil-works/*`
- `apps/server` must not import from `apps/web`

## OpenUI Seams

- Backend streaming and Pi `.jsonl` storage keep fenced blocks raw (no stripping or escaping)
- Client rendering goes through `splitter.ts` + `BlockRegistry.tsx`
- UI events route through the three-layer `ActionDispatcher` and `action.submit`
