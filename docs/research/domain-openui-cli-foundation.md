# 领域数据、OpenUI 与多流程平台 CLI 底座调研

- **日期**：2026-12-29
- **分支**：`review-openui-domain-arch`
- **状态**：桌面化之前的历史调研，路径和部署假设仅对应当时的代码。当前实现见[架构与边界](../architecture.md)。
- **参考资料**：
  - [shotgrid-js-sdk 文档索引（en）](https://shawnden-coder.github.io/shotgrid-js-sdk/en/)
  - [shotgrid-js-sdk 全量文档（llms-full.txt）](https://shawnden-coder.github.io/shotgrid-js-sdk/en/llms-full.txt)

## 背景与目标

后续计划在 `coco` 上接入领域数据（例如英雄联盟手游的皮肤数据），让 Agent 协同 **APM 管理**（按游戏业务语境主要是产品/运营/资产协同管理；若指 Application Performance Management，大载荷直查、实时视图与指标口径分离的结论同样适用）。核心诉求包括：

1. 大量业务语义（实体、枚举、口径、风险级别、跨系统映射）；
2. 生成式 UI（之前评估过 OpenUI）；
3. 数据分散在多个流程管理平台，计划以类似 `shotgrid-js-sdk` / `shotgrid-cli` 的 CLI 体系协助 Agent 操作数据。

---

## 一、`coco` 当前底座评估

### 结论

**不需要推翻重来**。当前 `coco` 作为“个人/单机通用 Agent”底座很干净；但升级到“领域数据 + 业务语义 + 多人协同 APM + 生产级 OpenUI”时，存在明确的 P0/P1 结构缺口。

### 可直接复用的部分（不动）

- **Pi-First + 双应用边界**：`scripts/check-boundaries.mjs` 守住 `apps/web` 与 `apps/server` 隔离，Agent Loop / Session / Skill 均托管给 `@earendil-works/pi-coding-agent`。
- **并发多会话事件流**：`apps/server/src/event-stream.ts` 与 `SessionSlot` 具备单调 `seq`、断线 `resync` 和 `controlEvents` 保护。
- **基础 OpenUI 接缝**：后端原样透传 fenced block；前端已有 `apps/web/src/renderers/splitter.ts`（支持未闭合块流式输出）、`BlockRegistry.tsx`（含 `ErrorBoundary` + `Suspense`）和三层 `apps/web/src/lib/actions.ts`。

### P0 — 会直接卡住领域数据与协同管理的底座缺陷

1. **底座仍是“编码/Shell Agent”，缺少领域工具层与业务语义层**
   - `apps/server/src/bridge.ts:270-275` 构造 `DefaultResourceLoader` 时只注入了 `approval.extension` 和 `createClientContextExtension`，`cwd` 固定为全局 `dirs.brainDir`，没有独立的领域 Tool / MCP 挂载、数据源适配器或业务 Ontology/口径字典注入机制。
   - `apps/server/src/approval.ts:27-68` 的风控分类完全硬编码为 `bash`/`powershell`/`read`/`write`/`edit` 及 `.env`、`auth.json` 正则。未来的业务写工具（改皮肤定价、上下架、排期、发布活动）会直接返回 `null`（默认放行、无审批），也无实体/字段级 diff 预览。
2. **缺少用户身份、RBAC 与操作审计归属**
   - `apps/server/src/auth.ts:12-24` 与 `apps/server/src/rpc/router.ts:21-54` 只有单一静态口令 `COCO_ACCESS_TOKEN`，上下文只有 `authenticated: boolean`。
   - 协作场景下无法区分操作者身份、项目权限与审批责任人；`sessionsDir` 和元数据全局共享，审批记录也没有 `actorId`。
3. **单机文件型存储撑不住业务对象与协同状态**
   - `apps/server/src/session-meta.ts` 使用单个 `sessions-meta.json` 全量序列化覆盖写；会话列表依赖 `SessionManager.list()` 扫磁盘。
   - 缺少关系型/结构化存储（如 SQLite / Postgres）来承载操作审计日志、幂等变更单、跨会话共享的任务/皮肤草稿/看板状态，以及供 OpenUI 直拉的数据快照。

### P1 — OpenUI 接缝上的 3 个结构断层

1. **工具结果被压成纯文本并 4KB 硬截断，缺少“数据与视图分离”通道**
   - `apps/server/src/bridge.ts:553-570` 和 `apps/server/src/messages.ts:138-144` 将 `toolResult` 转为纯文本并 `.slice(0, 4000)` 硬截断，`argsSummary` 截断到 400 字符。
   - 皮肤表、指标等结构化数据不应让 LLM 手写进 ` ```openui `（慢、贵、易截断、且易幻觉）。正确方式是：**工具产出带 `dataRef` 的结构化快照，OpenUI 只输出引用 `dataRef` 的布局声明，前端走 RPC 拉权威数据渲染**。
2. **三层 `ActionDispatcher` 的 `rpc` 层未接线，缺少可信协议与状态回写**
   - `apps/web/src/components/ChatView.tsx:332-347` 调用 `createActionDispatcher` 时未传 `rpcHandlers`，`layer: "rpc"` 目前是静默 no-op（`apps/web/src/lib/actions.ts:40-45`）。
   - `apps/server/src/bridge.ts:1143-1189` 将 `ui_action` 的 `params` / `formState` 直接 `JSON.stringify` 拼进 user prompt，并通过 HTML 注释 `<!-- coco:ui_action:... -->` 混存在正文里（`apps/server/src/messages.ts:4-32`）。
   - 缺失：action 白名单与 Zod Schema 校验、权限检查、以及卡片**原地状态回写**（`pending -> applied / failed` 持久化，刷新不丢失）。
   - 能力协商脆弱：`apps/web/src/hooks/useCoco.ts:21` 硬编码 `genui: "none"`；`bridge.ts:212-227` 仅靠 `existsSync(openuiSkillPath)` 追加一句话提示，缺少版本化的组件目录/Schema 同步；`slot.activeCapabilities`（`bridge.ts:975`）是会话级可变字段，多端并发发消息会相互覆盖。
3. **前端只有窄聊天气泡，缺少工作台画布 + 解析器边界脆弱**
   - `apps/web/src/App.tsx` 只有 `ChatView`，`InspectorPanel.tsx` 只是 268px 的会话概览，缺少“左侧对话 + 右侧常驻 Artifact / 皮肤详情 / 排期 / Diff 审阅台”插槽。
   - `apps/web/src/renderers/splitter.ts:43-56` 的 block ID 基于数组下标（非稳定服务端 `blockId`），且遇等长嵌套围栏会提前截断。

### P2 — 演进时很快会撞到的工程隐患

- **流式渲染重复解析**：`apps/web/src/components/ChatView.tsx:752-756` 和 `780-784` 在每次 `text_delta` 时对历史消息和流式正文全量执行 `splitMessageSegments()`，未做增量/memo。
- **契约层只有 `import type`**：缺少运行时共享 Zod Schema，业务实体、OpenUI 组件 Props 和 Action Payload 会在 `server` / `web` / Prompt 间三处漂移。
- **单全局 `EventStream` 与单例 `activeSessionId`**：`bridge.ts:142` 全局 4000 条 Ring Buffer 在多会话/多用户流式输出大段 DSL 时易互相挤出触发全量 `resync`；未传 `sessionId` 的请求依赖服务端全局 `activeSessionId`。
- **Provider 硬编码**：`providers.ts:5`、`config.ts:4-6`、`rpc/types.ts:294` 锁死 `deepseek`，不利于按任务切换擅长结构化输出或企业内网模型。

---

## 二、`shotgrid-js-sdk` / `shotgrid-cli` / `pi-shotgrid` 调研摘要

`shotgrid-js-sdk` 采用三包 Monorepo 设计（`shotgrid-js-sdk` → `shotgrid-cli` → `pi-shotgrid`），并与 `coco` 一样使用 TLA+ / Lean 4 + Mutation 测试做形式化校验，方向非常契合。

### 值得固化为多平台标准的亮点

| 维度                | `shotgrid-js-sdk` 现有设计                                                                                                                             | 价值                               |
| :------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- |
| 命令与标识          | `kubectl` 式动词优先 + 统一 `Type/ID`（`Task/123`）                                                                                                    | 自定义实体永远是数据而非生成子命令 |
| 离线自发现          | `commands --json` / `inspect <cmd> --json`（Zod 4 → JSON Schema 2020-12）                                                                              | Agent 按需查契约，不塞爆 Prompt    |
| 人 / Agent 分离     | `--json` 单信封、`stdout`/`stderr` 分离、统一退出码 `0/2/3/4/5/6/7/130`                                                                                | 机器可稳定解析错误与下一步动作     |
| 写入安全            | 192 状态策略核 + `--dry-run --diff` + 写入绝不自动重放；不确定结果返回退出码 `7`（`WRITE_OUTCOME_UNKNOWN`）及只读核验命令                              | 防止网络抖动导致重复写 / 静默损坏  |
| Schema 驱动与防注入 | 按线上 schema 强转字段值；`sanitizeInline` 转义控制字符                                                                                                | 防错类型、防远端备注藏 Prompt 注入 |
| Pi 插件封装         | `pi.registerTool` 结构化工具、`details.data` 保留解析后 JSON、默认 `SG:RO` fail-closed、`bash` 拦截透明包装器（`eval`、`node -e`、`powershell -c` 等） | 避免 shell 转义地狱与绕过审批      |

### 文档已明确的边界（接入时注意）

- **Phase D 未实现**：`batch`、`file` / 缩略图上传下载尚未实现（游戏皮肤资产管理强依赖）。
- **凭证平台限制**：本地 `auth login` 依赖 Windows DPAPI；Linux / macOS / Podman 容器必须走环境变量或独立凭证代理。
- **缓存 Token 未远端核验**：`auth status` 对有效缓存 Token 返回 `verified: false`。
- **无 `create` 幂等键**：目前靠禁止自动重放 + 人工核验兜底。
- **进程启动损耗**：SDK 的 `client-lifecycle` 文档明确指出，每次重建客户端（如反复 spawn CLI）会丢失内存 Token 缓存和 single-flight 刷新协调。
- **依赖宿主交互 UI**：`pi-shotgrid` 写操作强制要求 `ctx.hasUI === true` 并调用 `ctx.ui.confirm(...)`。

---

## 三、`pi-shotgrid` / `shotgrid-cli` 接入 `coco` 的 4 个致命接缝

1. **`ctx.hasUI` 断层（所有写操作会被永久拦死）**
   - `coco` 在无 TUI 的 Node 服务端跑 `createAgentSession`，没有实现 Pi UI Host 桥接；`approval.ts` 也不认识 `shotgrid` 等自定义结构化工具。
   - 必须把 `ctx.ui.confirm(...)` 桥接到 `coco` 的 `ApprovalController` 与 Web SSE 审批流。
2. **`details.data` 被丢弃 + 4KB 截断**
   - `pi-shotgrid` 保留了 `details.data`，但 `coco` 的 `bridge.ts:553-570` 和 `messages.ts:138-144` 完全忽略 `result.details`，导致 `Type/ID`、`meta.hasMore`、`error.recovery.command`、`outcome: "unknown"` 和业务表格数据丢失。
3. **凭证隔离冲突（`config.ts` vs CLI 子进程 env / 容器部署）**
   - `coco` 在启动时剥离敏感环境变量防止 `bash` 继承；而 Linux/Podman 容器无 Windows DPAPI。
   - 严禁将平台密钥放回全局 `process.env`，必须仅在结构化工具执行器或独立 Credential Broker 中按平台受控注入。
4. **`ApprovalRecord` / `ToolCallView` 表达能力不足**
   - `apps/server/src/rpc/types.ts:30-47` 中 `ApprovalRecord.preview` 仅为纯字符串，`ToolCallView.status` 只有 `running | completed | error`，无法结构化展示字段 Diff、`outcome: "unknown"` 和一键只读核验按钮。

---

## 四、多流程平台健壮底座蓝图（5 层架构）

```mermaid
flowchart TD
  Web["Web / OpenUI 工作台 (表格 / 详情抽屉 / Diff 审批卡 / 一键核验)"]
  Server["Coco Server (认证 / RBAC / actor 审计 / ApprovalBridge / ChangeSet 账本)"]
  Semantic["Semantic & Policy Layer (全局 URI / 业务字典 / 跨平台映射 / 风险分级)"]
  SG["ShotGrid Connector (SDK 常驻 provider / 受控 CLI)"]
  P2["Platform B Connector (同契约 CLI / MCP)"]
  P3["Platform C Connector (同契约 CLI / MCP)"]

  Web -->|"oRPC + dataRef 直拉数据 + Action RPC"| Server
  Server -->|"pi.registerTool + ctx.ui 桥 + details/dataRef"| Semantic
  Semantic --> SG
  Semantic --> P2
  Semantic --> P3
```

### 1. 统一《Agent-CLI 契约规范 v1》

把 `shotgrid-cli` 的优秀设计抽成多平台公共契约（或复用公共 `cli-kernel` 包）：

- **全局资源定位符**：升级 `Type/ID` 为 `<system>:<scope>:<Type>/<ID>`（例如 `sg:91:Task/123`、`lolm:prod:Skin/8801`、`jira:WR:Issue/456`），防跨平台 ID 撞车与写错环境。
- **统一的离线发现**：所有 CLI 必须支持 `commands --json` / `inspect <cmd> --json`，按需查契约，避免 N 个平台命令撑爆上下文。
- **统一的信封 / 退出码 / 安全核**：`stdout`/`stderr` 分离、`--validate` / `-n` / `-n --diff` / `-y`、统一退出码 `0/2/3/4/5/6/7/130`、`sanitizeInline` 控制字符转义、严格 JSON 解析。

### 2. 双模执行 + 凭证与身份代理

- **高频读 / OpenUI 直拉数据**：在 `coco` 服务端直接复用 `shotgrid-js-sdk` 的 `createClientProvider`（常驻进程共享 Token 缓存与 single-flight 刷新），避免每次渲染表格都 spawn 子进程。
- **受控 CLI 执行器**：使用 `execFile` 参数数组（不经 shell）按白名单注入单次凭据，或通过独立本机 Credential Broker/MCP Daemon 执行；彻底禁止通用 `bash` 读取任何平台凭据。
- **身份归属到真实的人**：引入 `actorId` / RBAC；对支持 `sudo_as_login` 的平台（如 ShotGrid REST `scope=sudo_as_login:<user>`），写操作携带真实操作人上下文，审计记录不再只挂在共享机器人名下。

### 3. 跨平台业务语义层 + `ChangeSet` 变更账本

- **业务语义层**（版本化目录，隔离 `CustomEntity32`、`sg_status_list` 等物理字段）：维护实体关系图、枚举口径、字段别名、跨平台主键映射与业务风险级别（`read` / `draft_write` / `prod_write` / `destructive`）。
- **`ChangeSet` 账本（SQLite/Postgres 持久化）**：多平台联动写操作先生成多步计划（`stepId`、`targetUri`、`diff`、依赖关系），统一审批后逐步执行并记录 `outcome`（`not_attempted / confirmed / rejected / unknown`）。任一步返回退出码 `7`（`unknown`）**立即熔断后续依赖步骤**，禁止自动重放，提供一键只读核验。

### 4. 打通 `coco` 与 Pi 插件的 3 个关键接缝

1. **结构化工具载荷通道（`details` → `dataRef`）**：保留 `result.details.data` 到有界快照存储并生成 `dataRef`；给 LLM 只回摘要 + 前 N 行，给 Web/OpenUI 通过 oRPC 按 `dataRef` 拉取完整分页数据与 `meta.hasMore`。
2. **Pi `ctx.ui` → `coco` Web 审批桥**：在 `createAgentSession` 侧提供 headless UI 适配器，将 `ctx.ui.confirm(...)` 映射到 `ApprovalController`；扩展 `ApprovalRecord`（`platform`、`targetUri`、`diff`、`riskLevel`、`actor`）和 `ToolCallView`（`outcome: "unknown"`、`recoveryCommand`）。
3. **接通 `ActionDispatcher` 的 `rpcHandlers`**：为 OpenUI 筛选、翻页、核验 `unknown` 写入、单步确认提供 Zod 白名单 RPC（零 LLM 成本 + 权限校验 + 卡片原地状态回写）。

### 5. 复用已有强项：扩展两块形式化验证（TLA+ / Lean 4）

- **Headless `ctx.ui` 审批桥**：验证在 SSE 断线、服务重启、并发会话切换下依然 fail-closed、不串审批、不重复派发。
- **跨平台 `ChangeSet` 状态机**：验证任一步出现 `unknown` / `rejected` / 取消信号时，后续依赖步骤绝不自动执行、绝不静默重放。

---

## 五、最小落地路线（按 ROI 排序）

1. **打通 `shotgrid-cli` 作为一号标杆连接器**
   - 在 `coco` 侧实现：`ctx.ui.confirm` → `ApprovalController` 桥、`result.details.data` → `dataRef` 通道、扩展 `ApprovalRecord`（diff）与 `ToolCallView`（`unknown` + `recoveryCommand`）。
   - 明确 Linux/Podman 无 DPAPI 场景下的凭证注入方案，隔离 `bash` 凭据访问。
2. **固化《Agent-CLI 契约 v1》并用第 2 个平台反向验证**
   - 用真实皮肤数据 / APM 平台接入校验 `<system>:<scope>:<Type>/<ID>` 与语义映射抽象，避免过度面向 ShotGrid 设计。
3. **落地 OpenUI 工作台画布 + `ChangeSet` 编排**
   - 接通 `rpcHandlers`、OpenUI 数据与布局分离（只引用 `dataRef`）、右侧常驻 Artifact / Diff 面板，并给 `splitter` 加 `memo` 与稳定块 ID。
   - 按业务需要补齐 `shotgrid-cli` Phase D（`batch`、文件/缩略图）。

---

## 待继续确认的问题

- [ ] **APM 范围确认**：后续涉及的“多个流程管理平台”具体是哪几个（除 ShotGrid 外，如 TAPD / Jira / 飞书多维表 / 内部皮肤配置库 / 监控平台）？
- [ ] **部署形态**：`coco` 服务端主要跑在 Windows 本机还是 Linux/Podman 容器？是否多人共用同一实例（决定 `actor`/RBAC 和 DPAPI vs Credential Broker 优先级）？
- [ ] **下一步优先产出**：先出《`coco` `details/dataRef` 与 `ctx.ui` 审批桥接口设计 RFC》，还是先出《多平台 Agent-CLI 契约 v1》？
