# Coco

Coco 是一个基于 **`@earendil-works/pi-coding-agent`**、**Hono**、**oRPC**、**React 19** 与 **Tailwind CSS v4** 的极简单容器个人 AI Agent。

## 快速开始

```bash
cp .env.example apps/server/.env
# 设置 COCO_ACCESS_TOKEN，以及至少一个 LLM Provider Key 或启动后在网页端 OAuth 登录
pnpm install
pnpm dev
```

- 开发模式前端：`http://localhost:5173`（已自动加载 `react-grab`，仅 dev 生效）
- 开发模式后端：`http://localhost:3000`
- 生产构建运行：`pnpm build && pnpm --filter @coco/server start`，访问 `http://localhost:3000`

## 文档导航

- [架构与边界](/architecture)：Pi-First 分层、AST 边界规则、OpenUI 接缝
- [多 Provider 与订阅](/providers)：Codex / Gemini 订阅 OAuth 登录与按需 API Key
- [部署与配置](/deployment)：`varlock` 环境变量 Schema 与 Podman 单容器部署
- [测试与形式化验证](/verification)：Vitest、冒烟脚本以及 TLA+ / Lean 4 形式化模型
