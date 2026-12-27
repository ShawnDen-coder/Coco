# Providers & Subscriptions

Coco reuses `@earendil-works/pi-coding-agent`'s `ModelRuntime` for multi-provider models and subscription sign-in.

## Supported Subscriptions

Click the key icon in the top bar (or the **配置模型账号** badge when unconfigured) to open the Providers modal:

| Provider                 | ID                | Method                               |
| :----------------------- | :---------------- | :----------------------------------- |
| OpenAI Codex             | `openai-codex`    | OAuth sign-in                        |
| Google AI Ultra (Gemini) | `google-ai-ultra` | OAuth sign-in (re-auth every 7 days) |
| OpenAI                   | `openai`          | ChatGPT OAuth or API key             |
| Google (Gemini API)      | `google`          | API key                              |
| Anthropic                | `anthropic`       | OAuth or API key                     |
| GitHub Copilot           | `github-copilot`  | Device-code sign-in                  |

## Credential Isolation

- **OAuth credentials** are stored in `DATA_DIR/secrets/auth.json` (directory mode `0700`), outside `brain/` so backups never include tokens.
- **API keys** from `apps/server/.env` or entered in the Web UI are registered with `modelRuntime.setRuntimeApiKey()` in memory only and stripped from `process.env`.
- `apps/server/src/approval.ts` flags `read`/`write`/`edit`/`bash`/`powershell` access to `secrets/` or `auth.json` as high risk.
