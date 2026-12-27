# 模型提供方（DeepSeek）

Coco 目前收紧为仅通过 **DeepSeek API Key** 接入，并继续复用 `@earendil-works/pi-coding-agent` 的 `ModelRuntime` 管理模型列表与推理调用。

## 配置方式

1. **环境变量（推荐）**：在 `apps/server/.env` 中设置 `DEEPSEEK_API_KEY=sk-...`。
2. **网页端临时配置**：点击右上角钥匙图标（或未配置时的 **配置 DeepSeek Key** 徽标），填入 `DEEPSEEK_API_KEY`。

## 凭证隔离策略

- **仅驻留内存**：无论是 `apps/server/.env` 还是网页端填写的 `DEEPSEEK_API_KEY`，均通过 `modelRuntime.setRuntimeApiKey("deepseek", key)` 注册到内存，不写入磁盘。
- **剥离环境变量**：启动时 `apps/server/src/config.ts` 会从 `process.env` 删除 `COCO_ACCESS_TOKEN`、`DEEPSEEK_API_KEY` 以及其他常见 LLM API Key，避免 `bash` 子进程继承敏感信息。
- **审批保护**：`apps/server/src/approval.ts` 仍会对 `secrets/` 与 `auth.json` 的读写及 shell 访问触发高风险审批。
