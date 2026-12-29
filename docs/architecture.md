# 架构与边界

Coco 坚持 **Pi-First + 极简双应用** 架构（仅 `apps/server` 与 `apps/web`，不拆 `packages/contract`）。

## 模块职责

- **`apps/server`**：
  - `src/index.ts`：启动装配、`varlock` 读取与密钥剥离、目录初始化、优雅停机（先释放 SSE/bridge 再关闭 HTTP）
  - `src/config.ts`：纯函数配置校验与环境变量敏感键删除
  - `src/errors.ts`：业务无关 `AppError` / `ConnectorError` 与 `toErrorMessage()`，由 `src/rpc/router.ts` 统一映射为 oRPC 错误
  - `src/auth.ts`：Cookie 名与常量时间比较 `safeEqual()`（统一鉴权逻辑位于 `src/domain/auth.ts`）
  - `src/messages.ts`：附件名清洗、`ui_action` 标记编解码、消息归一化（保留 `durationMs`/`dataRef`/`outcome`/`recoveryHint`）
  - `src/event-stream.ts`：单调递增 `seq` 的泛型 `EventStream<T>`（先挂载监听再回放、慢消费者有界队列降级 `resync_required`）
  - `src/approval.ts`：Pi `tool_call` 高危拦截扩展（必带超时自动拒绝，覆盖 `bash` `.env` 读取）
  - `src/providers.ts`：薄包装 `ModelRuntime` 内存 API Key 管理
  - `src/bridge/`：多会话并发 Pi `AgentSession` 门面（含 LRU 闲置槽淘汰、队列互斥锁与附件目录校验）
  - `src/connectors/`：`CliConnector` 受控外部 CLI 适配器（`shell: false`、最小化子进程环境、脱敏、`exit 7`）
  - `src/domain/`：传输无关的 L2 领域内核（`node:sqlite` + Drizzle ORM WAL、实例锁、RBAC/审计、持久化审批、预授权、ChangeSet DAG/CAS Outbox、原子数据集、租约调度器、声明式扩展、插件锁校验与 fail-closed `RunPolicy`）
- **`apps/web`**：
  - `electron/`：Electron 桌面壳（`contextIsolation`、`sandbox`、导航拦截、窗口控制与托管后端生命周期）
  - `src/lib/orpc.ts`：纯 `import type` 消费 `apps/server/src/rpc/router`
  - `src/hooks/coco-state.ts`、`useCoco.ts`、`useCocoStream.ts`：纯 Reducer、请求序号防竞态、SSE 重连与 401 处理
  - `src/renderers/`：`splitter.ts` + `BlockRegistry.tsx` + `ToolCardRegistry.tsx` + `surface-state.ts`
  - `src/genui/`：`library.tsx` + `OpenUIBlock.tsx`（Card 绑定上下文、服务端审批 diff 与参数回放）
  - `src/components/panels/`：`SchedulesPanel`、`DatasetsPanel`、`GovernancePanel`、`ExtensionsPanel`
  - `src/lib/actions.ts`：三层 `ActionDispatcher`（`local` / `rpc` / `agent`）
  - `src/plugins/`：受信任本机 Web 插件动态加载器

## 边界规则（`pnpm check:boundaries`）

- `apps/web/src` 只能通过 `import type` 引用 `apps/server/src/rpc/router`
- `apps/web/src` 禁止引入 `node:*`、`hono`、`@orpc/server`、`@earendil-works/*`
- `apps/web/electron` 禁止直接引用 `apps/server` 或 `apps/web/src`
- `apps/server/src/domain` 保持传输无关，禁止依赖 `hono`、`@orpc/server`、`@earendil-works/*`、具体 `connectors/*` 或 `rpc/`/`bridge/`/`server` 等外层模块
- `apps/server/src/types` 仅依赖 `zod`
- 禁止 `apps/web/src` 与 `apps/server/src` 内部循环依赖

## OpenUI 预留接缝

- 后端文本流和 Pi `.jsonl` 原样透传 fenced block，不做清洗或转义
- 客户端消息通过 `splitter.ts` + `BlockRegistry.tsx` 分段分发，接入 OpenUI 时只需注册 `openui` 渲染器
- 交互事件统一通过三层 `ActionDispatcher` 与 `action.submit` 流转
