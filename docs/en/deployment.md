# Deployment & Config

## Environment Schema (`varlock`)

Environment definitions live in `apps/server/.env.schema`:

```bash
pnpm env:generate
```

Common variables:

- `COCO_ACCESS_TOKEN` (required): shared token for Web Cookie login and Bearer API clients
- `PORT` (default `3000`)
- `DATA_DIR` (default `./.data`, `/data` in container)
- `APPROVAL_TIMEOUT_MS` (default `600000`)
- `SHUTDOWN_TIMEOUT_MS` (default `15000`)
- Optional LLM provider API keys (stripped from `process.env` at startup)

## Podman Single Container

Container definitions live in `container/` (`container/Dockerfile` and `container/compose.yml`):

```bash
# Configure apps/server/.env first
pnpm podman:build
pnpm podman:up
pnpm podman:logs
```

Persistent state lives on the `coco-data` volume at `/data`:

- `/data/brain/` (`AGENTS.md`, `MEMORY.md`, `.pi/sessions/`, `.pi/skills/`)
- `/data/secrets/` (`auth.json`, mode `0700`)
- `/data/workspaces/` (`inbox/`, `artifacts/`, `repos/`)
- `/data/tools/bin/`
