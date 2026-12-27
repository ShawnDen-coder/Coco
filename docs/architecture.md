# 架构与边界

Coco 坚持 **Pi-First + 极简双应用** 架构（仅 `apps/server` 与 `apps/web`，不拆 `packages/contract`）。

## 模块职责

- **`apps/server`**：
  - `src/index.ts`：启动装配、`varlock` 读取与密钥剥离、目录初始化、优雅停机
  - `src/config.ts`：纯函数配置校验与环境变量敏感键删除
  - `src/errors.ts`：业务无关 `AppError` 与 `toErrorMessage()`，由 `src/rpc/router.ts` 统一映射为 oRPC 错误
  - `src/auth.ts`：Cookie 名、常量时间比较 `safeEqual()`、`isRequestAuthenticated()`
  - `src/messages.ts`：附件名清洗、`ui_action` 标记编解码、消息归一化
  - `src/event-stream.ts`：单调递增 `seq` 的泛型 `EventStream<T>`（有界 Ring Buffer + 断线续流）
  - `src/approval.ts`：Pi `tool_call` 高危拦截扩展（必带超时自动拒绝）
  - `src/providers.ts`：薄包装 `ModelRuntime` 多 Provider OAuth / 内存 API Key 管理
  - `src/bridge.ts`：单一常驻 Pi `AgentSession` 薄门面
- **`apps/web`**：
  - `src/lib/orpc.ts`：纯 `import type` 消费 `apps/server/src/rpc/router`
  - `src/hooks/coco-state.ts` & `useCoco.ts`：纯 Reducer + SSE 重连与 `visibilitychange` 校准
  - `src/renderers/`：`splitter.ts` + `BlockRegistry.tsx` + `ToolCardRegistry.tsx`
  - `src/lib/actions.ts`：三层 `ActionDispatcher`（`local` / `rpc` / `agent`）

## 边界规则（`pnpm check:boundaries`）

- `apps/web` 只能通过 `import type` 引用 `apps/server/src/rpc/router`
- `apps/web` 禁止引入 `node:*`、`hono`、`@orpc/server`、`@earendil-works/*`
- `apps/server` 禁止引入 `apps/web`

## OpenUI 预留接缝

- 后端文本流和 Pi `.jsonl` 原样透传 fenced block，不做清洗或转义
- 客户端消息通过 `splitter.ts` + `BlockRegistry.tsx` 分段分发，接入 OpenUI 时只需注册 `openui` 渲染器
- 交互事件统一通过三层 `ActionDispatcher` 与 `action.submit` 流转
