# Model Provider (DeepSeek)

Coco is currently restricted to **DeepSeek API Key** only, while continuing to reuse `@earendil-works/pi-coding-agent`'s `ModelRuntime` for model metadata and inference calls.

## Configuration

1. **Environment variable (recommended)**: set `DEEPSEEK_API_KEY=sk-...` in `apps/server/.env`.
2. **Web UI (in-memory)**: click the key icon in the top bar (or the **配置 DeepSeek Key** badge when unconfigured) and enter `DEEPSEEK_API_KEY`.

## Credential Isolation

- **In-memory only**: whether provided via `apps/server/.env` or entered in the Web UI, `DEEPSEEK_API_KEY` is registered with `modelRuntime.setRuntimeApiKey("deepseek", key)` and never written to disk.
- **Env stripping**: at startup, `apps/server/src/config.ts` deletes `COCO_ACCESS_TOKEN`, `DEEPSEEK_API_KEY`, and other common LLM API keys from `process.env` so `bash` child processes never inherit secrets.
- **Approval protection**: `apps/server/src/approval.ts` continues to flag access to `secrets/` and `auth.json` as high risk.
