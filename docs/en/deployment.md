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
