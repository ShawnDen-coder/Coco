# 部署与配置

## 环境变量（`varlock`）

Schema 定义在 `apps/server/.env.schema`：

```bash
pnpm env:generate
```

常用变量：

- `COCO_ACCESS_TOKEN`（必填）：网页 Cookie 登录与 API Bearer 鉴权共用的单口令
- `PORT`（默认 `3000`）
- `DATA_DIR`（默认 `./.data`，容器内为 `/data`）
- `APPROVAL_TIMEOUT_MS`（默认 `600000`）
- `SHUTDOWN_TIMEOUT_MS`（默认 `15000`）
- 各类 LLM Provider API Key（可选，启动后从 `process.env` 剥离）
