# 多 Provider 与订阅

Coco 直接复用 `@earendil-works/pi-coding-agent` 的 `ModelRuntime` 来管理多模型与订阅登录。

## 支持的订阅与方式

点击右上角钥匙图标（或未配置时的 **配置模型账号** 徽标）打开管理弹窗：

| Provider                  | ID                | 接入方式                      |
| :------------------------ | :---------------- | :---------------------------- |
| OpenAI Codex              | `openai-codex`    | OAuth 订阅登录                |
| Google AI Ultra（Gemini） | `google-ai-ultra` | OAuth 订阅登录（7 天需重登）  |
| OpenAI                    | `openai`          | ChatGPT 订阅 OAuth 或 API Key |
| Google（Gemini API）      | `google`          | API Key                       |
| Anthropic                 | `anthropic`       | OAuth 或 API Key              |
| GitHub Copilot            | `github-copilot`  | 设备码登录                    |

## 凭证隔离策略

- **OAuth 凭证**：保存在 `DATA_DIR/secrets/auth.json`（目录权限 `0700`），**独立于 `brain/`**，避免备份记忆库时泄露 token。
- **API Key**：无论是 `apps/server/.env` 还是网页端临时填写，均通过 `modelRuntime.setRuntimeApiKey()` **仅驻留内存**，并从 `process.env` 中剥离。
- `apps/server/src/approval.ts` 会将针对 `secrets/` 与 `auth.json` 的读写和 shell 访问标记为高风险审批。
