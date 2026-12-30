# RFC 0001：面向用户可扩展垂类 ADE 的 P0 健壮性底座契约

- **日期**：2026-12-29
- **状态**：历史草案。下文引用的是桌面化前的基线，当前架构见[架构与边界](../architecture.md)。
- **基线提交**：`7630891`
- **目标读者**：Coco 平台研发与架构评审者（准备拆解 P0 实施切片）
- **关联文档**：
  - [领域数据、OpenUI 与多流程平台 CLI 底座调研](../research/domain-openui-cli-foundation.md)
  - [Lody 前端设计规范参考](../../apps/desktop/docs/lody-design-rules.md)
  - [形式化验证说明](../../verification/README.zh-CN.md)

---

## 摘要与核心主张

**核心主张**：Coco 无需推翻现有的 Pi-First 双应用架构。只要在现有底座上增加一个支持启动期不可变 Port 组合的 SQLite 领域内核（L2）和声明式扩展协议（L3），就可以在不写死具体业务的前提下，安全承载 ShotGrid/TAPD 协同、定时任务、固定操作与数据看板。反过来说，如果不先把 `EntityRef`、持久化审批与意图哈希、`unknown` 写熔断和原子快照发布固化在内核层，上层用户扩展越丰富，平台越容易陷入脏数据、越权审批和静默断更。

本 RFC 定义 P0 阶段要冻结的模块边界、核心契约、SQLite（WAL）表结构、故障恢复状态机和验收切片。具体的业务口径（如皮肤管线阶段、某项目的自定义字段映射、门禁会签人名单）不写进内核，而是留给后续用户通过 L3 声明式扩展包定义。

---

## 一、背景与已核实的现状缺口

当前仓库是干净的单机/通用聊天 Agent 底座，但以下 6 处实现会直接阻塞多平台数据操作、无人值守调度、固定操作与看板场景：

| 现状位置                                                                                                                                                                                                                                                                                                    | 已核实事实                                                                                                                           | 新场景下的失效后果                                                                                    |
| :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| [apps/server/src/bridge.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/bridge.ts)（`L270`）                                                                                                                                                       | `DefaultResourceLoader` 只注入 `approval.extension` 与 `createClientContextExtension`                                                | 无法挂载领域工具/MCP，也缺少统一的 `ctx.ui.confirm` 审批桥                                            |
| [apps/server/src/approval.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/approval.ts)（`L27-L68`, `L84`）                                                                                                                                         | `classifyToolCall` 只识别 `bash`/`powershell`/`read`/`write`/`edit`，其余返回 `null`（放行）；挂起记录仅存内存 `Map` 与 `setTimeout` | 自定义业务写工具默认免审批；服务重启丢失挂起单；无法承接定时任务跨小时挂起审批                        |
| [apps/server/src/auth.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/auth.ts) / [router.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/rpc/router.ts)（`L22`）                          | `RpcContext` 只有 `authenticated: boolean`，鉴权仅支持单个 `COCO_ACCESS_TOKEN`                                                       | 无法区分操作人、定时任务责任人或项目权限；审计记录无法归属到具体个人                                  |
| [apps/server/src/bridge.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/bridge.ts)（`L52`, `L878`, `L1143`）                                                                                                                                       | `seenRequests` 仅存内存 `Map`（上限 200）；`submitAction` 省略 `sessionId` 时遍历所有 warm slots 查找 `approvalId`                   | 重启后幂等去重失效；多用户并发下存在跨会话误审或越权审批风险                                          |
| [apps/server/src/session-meta.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/session-meta.ts)（`L74`, `L81`, `L98`）                                                                                                                              | `sessions-meta.json` 全量序列化覆写，`void this.persist()` 异步吞错并仅打印 `console.warn`，无跨进程锁                               | `inFlightTurn` 落盘失败会导致崩溃后漏标中断；双开进程会互相静默覆写；无法承载审计、变更单和看板数据集 |
| [apps/server/src/event-stream.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/event-stream.ts)（`L16`） / [index.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/index.ts)（`L119-L126`） | `EventStream.seq` 从内存 `0` 开始；`shutdown` 直接 `server.close()` + `bridge.dispose()` 并在 `shutdownTimeoutMs` 后强退             | 重启后 `seq` 归零可能导致前端旧游标丢弃新事件；强退会截断在途外部写与数据同步                         |

此外，[bridge.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/bridge.ts)（`L542-L554`）目前将工具输出转成纯文本并按 `4000` 字符截断，丢弃了 `result.details`。该缺口属于 P1 结构化载荷通道，但 P0 必须提前把持久化快照表与接口位置留出。

---

## 二、目标与非目标

### P0 目标

1. **Entity-First 锚点**：在会话之上建立跨平台业务对象定位符与关系表，让会话、审批、变更单、巡检发现和看板都可挂接到业务实体。
2. **三入口复用固定操作**：同一份 `Operation` 定义同时服务 Agent 工具调用、定时任务和 Web/看板按钮，定时同步与看板渲染完全绕开 LLM。
3. **双部署模式兼容**：通过启动期不可变 Port 组合支持 **Team C/S**（内网常驻服务，承担共享看板与定时任务）和 **Local**（单机模式，允许仅依赖本机登录态/DPAPI 的业务妥协运行）。
4. **可信且崩溃安全的运行语义**：守住 `unknown` 写熔断、`preimageHash` + `canonicalArgsHash` 防漂移/篡改、`fencing_token` 防重入、`staging -> 校验 -> 原子切换` 保看板这 4 条核心机制。
5. **用户可扩展边界**：确立声明式 `Extension Manifest` 最小骨架，让用户（或人 + Agent 协同）能安全添加词典、对账规则、组合操作和看板，同时把失败爆炸半径隔离在单扩展内。

### P0 非目标（明确暂缓）

- 不自建完整账号注册、找回密码或组织架构后台；Team C/S 优先对接企业 SSO 或反向代理可信头。
- 不引入 Postgres、Redis、BullMQ 或分布式集群；单实例阶段使用 SQLite（WAL）加进程内调度器与租约锁。
- 不构建拖拽式低代码流程编排器或自由 BI 画布；用户扩展统一采用声明式 Manifest + Agent 起草 + Diff 发布。
- 不引入 Loro CRDT、E2EE P-384 设备配对或 ACP 多 Coding Agent 抽象。
- 不在 P0 实现 OpenUI 渲染画布、多级会签流、冻结期日历和企微/飞书回调渠道（只预留对应字段和状态位）。

---

## 三、总体架构：L0–L3 分层与硬边界

Coco 沿用“极简双应用 Monorepo（`apps/server` 与 `apps/web`）”约束，但在逻辑上划分四层：

```mermaid
flowchart TD
  subgraph L3["L3 用户可扩展层（声明式 Extension Manifest）"]
    Ext["口径词典与 Skill / 实体映射 / 对账规则 / 组合 Operation / Schedule / 看板声明"]
  end

  subgraph L2["L2 领域运行内核（apps/server/src/domain/*）"]
    Core["Principal + RBAC + Audit / EntityRef / Operation + ChangeSet / Approval + Gate / Scheduler / Dataset"]
  end

  subgraph L1["L1 平台连接器（apps/server/src/connectors/*）"]
    SG["ShotGrid Connector"]
    TAPD["TAPD Connector"]
    More["后续平台 Connector"]
  end

  subgraph L0["L0 现有底座（复用不动）"]
    Pi["Pi SDK（AgentSession / Skills / JSONL）"]
    Http["Hono + oRPC + EventStream（补 serverEpoch）"]
    Web["React + Vite + 可扩展 Sidebar + OpenUI 接缝"]
  end

  DB[("SQLite WAL（索引 / 账本 / 调度 / 数据集 / 扩展版本）")]

  Web -->|"oRPC 直查看板 / 触发 manual Operation / 提交审批"| Http
  Http --> Core
  Ext -->|"受控声明与校验加载"| Core
  Core -->|"工具注册 + ctx.ui 审批桥"| Pi
  Core -->|"舱壁限流 + CredentialPort"| SG
  Core -->|"舱壁限流 + CredentialPort"| TAPD
  Core -->|"舱壁限流 + CredentialPort"| More
  Core --> DB
```

### 模块归属与依赖方向

| 层级   | 目录/载体                                                                                  | 负责内容                                                                                               | 禁止依赖/出现的内容                                                  |
| :----- | :----------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------- |
| **L0** | 现有 `apps/server/src/{index,config,server,event-stream,providers}.ts` 与 `apps/web/src/*` | Agent 会话循环、HTTP/RPC 传输、事件流、前端外壳与侧栏注册表                                            | 禁止硬编码 `shotgrid`、`tapd`、`skin` 或具体项目自定义字段           |
| **L1** | `apps/server/src/connectors/<system>/`                                                     | 外部平台原子读写原语、Schema 自发现、限流/熔断舱壁、Token 刷新                                         | 禁止直接操作 SQLite 业务表或绕过 `CredentialPort` 读取 `process.env` |
| **L2** | `apps/server/src/domain/`                                                                  | `Principal`、`EntityRef`、`Operation`、`ChangeSet`、`Approval`、`Scheduler`、`Dataset`、扩展加载与沙箱 | 禁止写死任何单一平台或垂类业务实体名；只能通过接口注册 L1/L3         |
| **L3** | 数据目录下的受控扩展包（如 `<dataDir>/extensions/` + SQLite `extension_revisions`）        | 用户或 Agent 起草的口径、映射、规则、组合操作、调度、看板声明                                          | 禁止向主进程加载任意 JS；禁止绕过风险合成降低审批等级                |

拟在现有 [scripts/check-boundaries.mjs](../../scripts/check-boundaries.mjs) 上补充两条静态规则：

1. 保留现有 `apps/web` ↔ `apps/server` 边界不变。
2. 禁止 `apps/server/src/domain/` 反向引用具体 `apps/server/src/connectors/<platform>/` 实现（只能引用 `connectors/types.ts` 公共契约），防止内核退化成单平台特例。

### 启动期不可变 Port 组合（Local vs Team C/S）

借鉴 Lody 的启动期不可变装配原则，运行模式在进程启动时由配置决定一次，运行期不允许热切，避免业务代码中散落 `if (isLocal)` 分支：

- **`AuthPort`**：`local` 模式将回环请求或有效 `COCO_ACCESS_TOKEN` 映射为固定本地 `Principal`；`team` 模式通过可插拔适配器校验企业 SSO / 反向代理可信头。
- **`CredentialPort`**：按连接器声明的 `credentialMode`（`server_secret` / `local_keyring` / `delegated_user`）受控取凭据。如果某连接器在当前部署模式下缺少可用凭据源，启动时将其标为 `unavailable_in_mode`，不阻塞其他连接器启动，也不把个人凭据明文迁往中心库。
- **`StoragePort`**：定义方言无关的薄仓储接口，P0 提供 SQLite（WAL）实现；后续出现多实例并发写需求时可替换为 Postgres 实现。

**业务妥协规则**：因为定时任务和共享看板要求常驻在线，所以默认推荐 **Team C/S** 作为主实例；只依赖个人本机 DPAPI 或暂时拿不到服务端机器账号的平台动作允许标记 `local_only`，在 Local 实例运行。

### 借鉴与舍弃 Lody 的边界

| 决策     | 内容                                                                    | 理由                                                                          |
| :------- | :---------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| **借鉴** | 启动期不可变 Port + 公共边界检查                                        | 与 Local / Team C/S 双模式目标一致，阻止隐式耦合                              |
| **借鉴** | Durable / Ephemeral 分离 + Durable Outbox                               | `datasets`/`approvals`/`audit_logs` 持久落库，SSE 增量与工具进度保持瞬时      |
| **借鉴** | 审批响应绑定意图哈希                                                    | 防止审批后参数被篡改或重放                                                    |
| **借鉴** | `ScheduleTriggerSchema`（`manual`/`once`/`interval`/`cron`）+ 变更 Diff | 统一固定操作与定时任务引擎；防止修改 cron 或白名单变成后门                    |
| **舍弃** | Loro CRDT                                                               | 外部权威平台（ShotGrid/TAPD）与变更账本需要单一真相源，不能用 CRDT 合并写操作 |
| **舍弃** | E2EE 与 P-384 多机配对                                                  | 内网 Team C/S 与本机回环场景使用 HTTPS + SSO/Token 即可                       |
| **舍弃** | ACP 多 Coding Agent 抽象                                                | Coco 坚持 Pi-First，需要抽象的是业务连接器与 `Operation`                      |

---

## 四、L2 核心契约骨架

以下 TypeScript 接口定义 P0 必须冻结的公共边界（运行时校验统一使用 Zod 4）：

### 1. `Principal`、`StandingGrant` 与 RBAC

```ts
export type Role = "viewer" | "operator" | "approver" | "admin";

export type Principal =
  | {
      kind: "user";
      actorId: string;
      displayName: string;
      roles: Role[];
      scopes: string[]; // 例如 ["sg:91", "tapd:12345"] 或 ["*"]
      authMode: "local" | "team";
    }
  | {
      kind: "scheduler";
      actorId: string; // 例如 "scheduler:<jobId>"
      ownerActorId: string; // 创建/负责该任务的真实用户
      grantId: string | null; // 预授权策略 ID；无则任何写操作均挂起待审
      scopes: string[];
    };

export interface StandingGrant {
  grantId: string;
  ownerActorId: string;
  allowedOperationIds: string[];
  allowedScopes: string[];
  maxRiskLevel: "read" | "draft_write"; // prod_write / destructive 默认不允许预授权
  maxAffectedRows: number;
  expiresAt: string;
  revokedAt?: string;
}
```

**审计原则**：无论底层连接器使用机器账号还是透传 `sudo_as_login`，`audit_logs` 都必须记录真实的 `actorId`；若 `principal.kind === "scheduler"`，同时记录 `ownerActorId` 与 `grantId`。

### 2. `EntityRef`（跨平台锚点）

```ts
/**
 * 物理锚点格式：<system>:<scope>:<Type>/<ID>
 *   示例：sg:91:Task/123, tapd:12345:Story/8891
 * 业务聚合锚点格式：entity:<namespace>:<Type>/<ID>
 *   示例：entity:game-a:Skin/8801
 */
export type CanonicalUri = `${string}:${string}:${string}/${string}`;

export interface EntityRef {
  uri: CanonicalUri;
  system: string;
  scope: string;
  entityType: string;
  entityId: string;
  displayLabel?: string;
}
```

### 3. `Connector` 与舱壁隔离

```ts
export type CredentialMode = "server_secret" | "local_keyring" | "delegated_user";
export type RiskLevel = "read" | "draft_write" | "prod_write" | "destructive";

export interface ConnectorDescriptor {
  system: string;
  credentialMode: CredentialMode;
  supportedScopes: string[];
  maxConcurrency: number;
  rateLimitPerMinute: number;
  requestTimeoutMs: number;
}

export interface ConnectorHealth {
  system: string;
  state:
    | "healthy"
    | "degraded_rate_limit"
    | "degraded_auth_required"
    | "circuit_open"
    | "unavailable_in_mode";
  lastError?: string;
  updatedAt: string;
}
```

硬约束：

- 受控 CLI 子进程一律使用 `execFile` 参数数组（禁用 shell 拼接），按连接器白名单注入单次凭据；继续保留 [config.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/config.ts) 剥离 `process.env` 的基线，确保通用 `bash` 读不到任何平台凭据。
- 只读请求遇 `429`/`502`/`503`/网络超时才允许带抖动指数退避（尊重 `Retry-After`）；写请求在发出字节后遇超时或 5xx **禁止自动重试**，必须返回 `outcome: "unknown"`。
- 收到 `401`/`403`（凭据失效或吊销）时立即将连接器状态置为 `degraded_auth_required` 并告警，禁止循环重试。
- 高频只读与看板同步优先使用常驻 SDK Provider（复用 Token 缓存与 single-flight 刷新），避免每次查询都 spawn 子进程。

### 4. `Operation`、`ChangeSet` 与风险合成

同一份 `Operation` 注册项同时暴露给三个入口：**Pi Agent Tool**、**Scheduler Job**、**Web/看板 `rpc` 按钮**。

```ts
export interface DiffEntry {
  targetUri: CanonicalUri;
  field: string;
  before: unknown;
  after: unknown;
}

export interface OperationPreview {
  targetUris: CanonicalUri[];
  preimageHash: string; // 目标实体当前状态哈希，用于执行前 CAS 校验
  diffs: DiffEntry[];
  affectedRows: number;
  effectiveRiskLevel: RiskLevel; // 由服务端按底层原子原语向上合成
  canonicalArgsHash: string; // 规范化参数哈希，绑定到审批单
}

export interface StepExecutionResult {
  outcome: "confirmed" | "rejected" | "unknown";
  data?: unknown;
  recoveryHint?: string; // unknown 时提供的只读核验指令/查询参数
  errorMessage?: string;
}
```

**风险合成规则**：组合 `Operation` 的 `effectiveRiskLevel` 等于它引用的所有原子原语中的最高风险级别，并取声明值与计算值的较大者。风险级别只升不降，用户扩展无法将写操作降级为 `read` 或免审批。

### 5. `Approval` 与 `Gate`（持久化审批）

```ts
export type ApprovalKind =
  "tool_call" | "operation" | "extension_change" | "schedule_change" | "business_gate";
export type ApprovalStatus = "pending" | "approved" | "denied" | "expired" | "superseded";

export interface ApprovalRecord {
  approvalId: string;
  kind: ApprovalKind;
  status: ApprovalStatus;
  requesterActorId: string;
  ownerActorId?: string;
  targetScope: string;
  sessionId?: string;
  jobRunId?: string;
  changesetId?: string;
  entityUris: CanonicalUri[];
  riskLevel: RiskLevel;
  canonicalArgsHash: string;
  preimageHash?: string;
  serverComputedDiff: DiffEntry[]; // 必须由服务端计算，禁止采信 LLM 自述摘要
  requiredRole: Role;
  expiresAt: string;
  decidedByActorId?: string;
  decidedAt?: string;
  decisionReason?: string;
}
```

- **Pi `ctx.ui.confirm` 桥**：在 `createAgentSession` 中注入 headless UI 适配器，将 `ctx.ui.confirm(...)` 路由到持久化 `ApprovalRecord`。
- **强绑定校验**：`approval.resolve` 必须同时校验 `(approvalId, targetScope, actorId, requiredRole)` 与 `canonicalArgsHash`，移除现有 [bridge.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/bridge.ts)（`L1143`）省略 `sessionId` 跨 slot 搜索审批单的兜底分支。
- **执行前 CAS 校验**：审批通过后执行前必须重读远端生成新 `preimageHash`；若与审批单记录不一致，将该审批置为 `superseded`，拒绝覆盖写并要求重新预览。
- **预留 `business_gate`**：当前仅支持单人审批决策；后续需要多角色会签或冻结窗拦截时，扩展为关联同一 `gateId` 的多条审批记录或策略检查即可，无需改动核心表结构。

### 6. `Schedule` 统一触发模型

```ts
export type ScheduleTrigger =
  | { type: "manual" }
  | { type: "once"; runAt: string }
  | { type: "interval"; everyMs: number }
  | { type: "cron"; expr: string; timezone: string };

export type MisfirePolicy = "skip" | "coalesce" | "catch_up";
```

- `manual` 覆盖看板手动刷新与用户触发固定操作，`once`/`interval`/`cron` 覆盖定时同步与巡检。
- 修改定时任务的触发器、目标 `Operation` 或 `grantId` 时，本身产生 `kind: "schedule_change"` 的审批与 Diff。
- 定时任务执行中若遇到未预授权或高风险写操作，立即写入持久化 `approvals` 并将 `job_run` 置为 `waiting_approval`，**立刻释放 worker 槽位**，禁止 `await` 挂起阻塞调度器。

### 7. `Dataset` 与 `dataRef` 数据分离

- **`Dataset`（持久化业务数据集）**：由定时同步任务按周期写入 staging 批次，经过数据质量闸门（Schema/枚举检查、主键唯一性、非空与行数骤降阈值）后，在短事务内原子切换 `current_snapshot_id`。看板只查询本地 `current_snapshot_id`，并显式展示 `syncedAt` 与过期告警（超过 `staleAfterMs` 标黄/标红）。
- **`dataRef`（会话态临时快照）**：供聊天中单次查询结果的 OpenUI 表格直拉，带 `expiresAt`（TTL 清理），不作为看板数据源。

---

## 五、L3 用户可扩展声明式协议（`Extension Manifest`）

为保证垂类业务方向由用户按实际需求拓展，同时不把任意代码放进服务端主进程，P0 定义最小声明式扩展包契约：

```ts
export type ExtensionStatus = "draft" | "validated" | "active" | "disabled";
export type ExtensionScope = "personal" | "project" | "team"; // 首期实现范围见未决决策

export interface ExtensionManifest {
  extensionId: string;
  version: number;
  title: string;
  scope: ExtensionScope;
  ownerActorId: string;
  status: ExtensionStatus;
  /** 1. 口径词典、枚举说明、Pi Skill 文本引用（不可包含可执行脚本） */
  glossary?: Array<{ term: string; aliases: string[]; definition: string; skillRef?: string }>;
  /** 2. 跨平台实体关联声明（指定源 dataset 与主键映射字段） */
  entityMappings?: Array<{
    id: string;
    leftDatasetId: string;
    leftKeyField: string;
    rightDatasetId: string;
    rightKeyField: string;
    relation: string;
  }>;
  /** 3. 基于本地 dataset 的只读检查/对账规则（生成 findings） */
  checks?: Array<{
    id: string;
    title: string;
    datasetId: string;
    severity: "info" | "warning" | "critical";
    queryRef: string; // P0 先绑定受限只读查询 DSL（见未决决策）
  }>;
  /** 4. 组合已有原子 Operation 的流程声明（风险由服务端自动合成） */
  workflows?: Array<{
    id: string;
    steps: Array<{
      stepId: string;
      operationId: string;
      dependsOn?: string[];
      argsTemplate: Record<string, unknown>;
    }>;
  }>;
  /** 5. 看板视图声明（只引用 dataset 与字段口径） */
  dashboards?: Array<{
    id: string;
    title: string;
    datasetIds: string[];
    widgets: Array<{
      id: string;
      type: "kpi" | "table" | "findings";
      title: string;
      config: Record<string, unknown>;
    }>;
  }>;
}
```

### 「人 + Agent」共建与发布流程

1. 用户用自然语言描述垂类需求（例如“检查哪些已提测需求关联的制作任务还没完成”）。
2. Agent 根据平台暴露的扩展 Schema 与现有 `dataset` 字段清单，生成一份 `draft` Manifest。
3. 服务端执行静态 Schema 校验、引用完整性检查、风险合成计算和只读 Dry-run 试跑，输出变更 Diff 与试跑样本。
4. 用户审阅 Diff 并确认后，创建 `extension_change` 审批记录，将新版本切换为 `active`；保留上一版本以便一键回滚。

### 用户扩展的 5 条安全护栏

1. **禁止任意脚本注入主进程**：Manifest 只接受声明式配置和受限查询表达式，不允许动态 `eval` 或导入 JS 模块。
2. **风险只升不降**：服务端按 `workflows[].steps` 引用的底层 `Operation` 重新计算风险级别，忽略 Manifest 中任何企图降低风险的字段。
3. **只读沙箱与计算限额**：对账规则与看板查询只能读取已发布的 `dataset` 视图，强制执行行数上限与超时中止。
4. **变更本身走 Diff 与回滚**：任何扩展启用、升级和禁用都写入 `extension_revisions` 与 `audit_logs`。
5. **故障爆炸半径隔离**：单个扩展校验失败、规则报错或查询超时时，只将其状态降级为错误并告警，不得阻塞内核、调度器或其他扩展。

---

## 六、SQLite（WAL）最小数据模型

**存储原则**：

- 继续保留 Pi 的 `.jsonl` 会话原文存储不动，SQLite 只通过 `session_id` 弱引用。
- 进程启动时对数据目录获取独占文件锁（PID/锁文件），杜绝双实例误开同一个 SQLite 文件。
- 固定连接设置：`journal_mode = WAL`、`busy_timeout = 5000`、`foreign_keys = ON`、`synchronous = NORMAL`。
- 写入收敛到单写串行队列；**严禁在 SQLite 事务内 `await` 外部 HTTP 或 CLI**。
- 数据库迁移版本化，且执行迁移前自动备份 `.sqlite` 文件；定期执行 `wal_checkpoint` 与 TTL 清理。

### P0 最小表清单（5 组）

| 分组                 | 表名                  | 关键字段与约束                                                                                                                                                                                                                                                                       | 用途                                                    |
| :------------------- | :-------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------ |
| **运行态与会话索引** | `server_state`        | `key PK`, `value`（含单调递增 `server_epoch`）                                                                                                                                                                                                                                       | 解决 `EventStream.seq` 重启归零问题                     |
|                      | `session_meta`        | `session_id PK`, `owner_actor_id`, `entity_uri`, `archived`, `pinned`, `unread`, `group_id`, `in_flight_turn_json`, `last_turn_failure_json`, `updated_at`                                                                                                                           | 替代 `sessions-meta.json`，支持同步落盘与按实体索引会话 |
| **治理与审计**       | `approvals`           | `approval_id PK`, `kind`, `status`, `requester_actor_id`, `target_scope`, `session_id`, `job_run_id`, `changeset_id`, `risk_level`, `canonical_args_hash`, `preimage_hash`, `diff_json`, `required_role`, `expires_at`, `decided_by_actor_id`, `decided_at`                          | 持久化审批单与定时任务挂起审批                          |
|                      | `standing_grants`     | `grant_id PK`, `owner_actor_id`, `allowed_operations_json`, `allowed_scopes_json`, `max_risk_level`, `max_affected_rows`, `expires_at`, `revoked_at`                                                                                                                                 | 定时任务最小权限预授权                                  |
|                      | `audit_logs`          | `audit_id PK`, `ts`, `actor_id`, `owner_actor_id`, `grant_id`, `action`, `target_uri`, `outcome`, `detail_json`                                                                                                                                                                      | 只追加审计账本                                          |
| **实体与巡检**       | `entity_links`        | `left_uri`, `right_uri`, `relation`, `extension_id`, `created_at`, `PRIMARY KEY(left_uri, right_uri, relation)`                                                                                                                                                                      | 跨平台对象关联与聚合锚点                                |
|                      | `findings`            | `finding_id PK`, `extension_id`, `check_id`, `entity_uri`, `severity`, `status(open/ack/resolved/ignored)`, `summary`, `dedupe_key`, `job_run_id`, `updated_at`                                                                                                                      | 承载定时对账/风险发现并对接看板与 Agent                 |
| **操作、变更与调度** | `changesets`          | `changeset_id PK`, `operation_id`, `requester_actor_id`, `status(draft/waiting_approval/running/completed/partial_failed/blocked_unknown/cancelled)`, `preimage_hash`, `created_at`, `updated_at`                                                                                    | 多步操作头记录                                          |
|                      | `changeset_steps`     | `changeset_id`, `step_id`, `depends_on_json`, `operation_id`, `target_uri`, `idempotency_key UNIQUE`, `canonical_args_hash`, `before_json`, `after_json`, `outcome(not_attempted/in_flight/confirmed/rejected/unknown)`, `recovery_hint`, `PRIMARY KEY(changeset_id, step_id)`       | Durable Outbox 与逐步熔断账本                           |
|                      | `jobs`                | `job_id PK`, `operation_id`, `extension_id`, `owner_actor_id`, `grant_id`, `trigger_json`, `misfire_policy`, `enabled`, `stale_after_ms`, `last_success_at`, `consecutive_failures`, `updated_at`                                                                                    | 统一管理 `manual`/`once`/`interval`/`cron` 任务         |
|                      | `job_runs`            | `run_id PK`, `job_id`, `scheduled_for`, `trigger_source`, `status(pending/running/waiting_approval/succeeded/failed/aborted/interrupted_unknown)`, `lease_owner`, `lease_expires_at`, `fencing_token`, `error_message`, `started_at`, `finished_at`, `UNIQUE(job_id, scheduled_for)` | 防重复触发、租约接管、重启恢复                          |
| **数据集与扩展版本** | `datasets`            | `dataset_id PK`, `owner_extension_id`, `schema_version`, `current_snapshot_id`, `stale_after_ms`, `last_synced_at`, `last_sync_status`                                                                                                                                               | 看板元数据与新鲜度标识                                  |
|                      | `dataset_snapshots`   | `snapshot_id PK`, `dataset_id`, `row_count`, `checksum`, `status(staging/active/rejected/expired)`, `quality_report_json`, `created_at`                                                                                                                                              | 原子快照发布记录                                        |
|                      | `sync_cursors`        | `dataset_id`, `source_system`, `source_scope`, `cursor_value`, `updated_at`, `PRIMARY KEY(dataset_id, source_system, source_scope)`                                                                                                                                                  | 增量同步断点                                            |
|                      | `data_snapshots`      | `data_ref PK`, `session_id`, `payload_path`, `byte_size`, `expires_at`                                                                                                                                                                                                               | 会话态 `dataRef` 索引（供 P1 OpenUI 直拉）              |
|                      | `extension_revisions` | `extension_id`, `version`, `status`, `scope`, `owner_actor_id`, `manifest_json`, `checksum`, `created_at`, `PRIMARY KEY(extension_id, version)`                                                                                                                                      | 用户扩展版本快照与一键回滚                              |

_说明_：实际数据集行载荷建议按 `snapshot_id` 存储在独立只读分表或受控 Parquet/JSONL/SQLite 子表（带大小上限与保留期），避免单个 `datasets` 表膨胀拖慢治理与调度写入；具体物理布局在 Slice 2 实施时按实测数据量定型。

---

## 七、关键状态机、故障恢复与优雅停机

### 1. `ChangeSet` 写步骤状态机（含 `unknown` 熔断）

```mermaid
stateDiagram-v2
  [*] --> not_attempted
  not_attempted --> in_flight: CAS preimage 校验通过且拿到租约
  not_attempted --> rejected: preimage 漂移或审批拒绝/过期
  in_flight --> confirmed: 平台明确返回成功
  in_flight --> rejected: 平台明确返回未执行错误
  in_flight --> unknown: 超时 / 断连 / 5xx / 进程崩溃中断
  unknown --> confirmed: 人工或只读核验确认已生效
  unknown --> rejected: 人工或只读核验确认未生效
```

- 任一步骤进入 `unknown`，立即将所属 `ChangeSet` 置为 `blocked_unknown`，所有 `depends_on` 依赖它的后续步骤保持 `not_attempted`，禁止自动执行或重放。
- 仅当核验动作把 `unknown` 显式结算为 `confirmed` 或 `rejected` 后，才允许人工决定继续或终止。

### 2. 重启恢复矩阵

| 崩溃前处于进行中的对象             | 启动扫描动作                                                          | 原因                                                                 |
| :--------------------------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------- |
| `session_meta.in_flight_turn_json` | 标为 `interrupted_by_restart`，清空 `in_flight`                       | 沿用现有策略，绝不自动重放有副作用轮次                               |
| `server_state.server_epoch`        | 自增 `+1`                                                             | 前端重连发现 `serverEpoch` 变化时强制拉全量快照，杜绝旧 `seq` 吞事件 |
| `job_runs`（纯只读同步且租约过期） | 标为 `aborted`，按 `misfire_policy` 决定补跑（`coalesce` 最多补一次） | 只读同步幂等安全                                                     |
| `job_runs`（含写步骤且租约过期）   | 标为 `interrupted_unknown` 并告警                                     | 防止崩溃前已发出的写请求被重复执行                                   |
| `changeset_steps` 处于 `in_flight` | 标为 `unknown` 并熔断所属 `ChangeSet`                                 | 无法判定崩溃瞬间远端是否已落盘                                       |
| `approvals` 处于 `pending`         | 若未过期则保留待审；已过期则结算为 `expired`                          | 支持定时任务跨重启挂起审批                                           |
| `dataset_snapshots` 处于 `staging` | 清理或标记为 `rejected`，保留 `current_snapshot_id`                   | 确保看板永不被半截批次污染                                           |

### 3. 分级优雅停机（替换当前 [index.ts](https://github.com/ShawnDen-coder/Coco/blob/76308912cf10c7581fd3f09f47f86db7298f5102/apps/server/src/index.ts) 粗暴退出）

1. 收到 `SIGTERM`/`SIGINT` 后立即置 `draining = true`，停止派发新 Job，HTTP/RPC 拒绝新写请求（返回 `503`）。
2. 中止纯只读 `dataset` 同步并释放对应租约，未完成 staging 批次标 `rejected`。
3. 在 `shutdownTimeoutMs` 窗口内等待在途 `changeset_step` 写请求和 SQLite 事务收尾；超时仍未返回的写步骤强制落盘为 `unknown`（并记 `recovery_hint`），最后执行 `wal_checkpoint` 并释放实例文件锁。

### 4. 防间接 Prompt 注入与安全边界

- 外部平台文本（如任务备注、Bug 描述）进入 Prompt 前执行控制字符转义（沿用 `sanitizeInline` 规则），并显式包裹为不可信数据字段。
- LLM 无权指定 `riskLevel`、无权签发 `StandingGrant`、也无权跳过审批。审批卡展示的 `targetUri`、风险级别与字段级 `diff` 必须由服务端重算并落库。
- `StandingGrant` 过期或被吊销后，下一拍调度与执行前复检立即生效。

---

## 八、可验证性与形式化模型计划

### 5 条不可违反的底座不变式

1. **写不盲重试**：写请求发出后若进入 `unknown` 或跨重启中断，未经只读核验绝不自动重放。
2. **过期不覆写**：审批时的 `preimageHash` 与执行前重读结果不一致时，必然拒绝覆盖写。
3. **脏数据不上板**：`Dataset` 快照发布必须通过质量闸门并在短事务内原子切换，失败保留上一版健康快照并标过期。
4. **LLM 不参与放行**：风险合成、权限判定、预授权校验和审批 Diff 全部由服务端确定性代码完成。
5. **故障域隔离**：单个连接器故障/鉴权失效、单个用户扩展出错或单次定时任务挂起审批，均不得拖死其他模块。

### 拟扩展的形式化验证（延续 [verification/README.zh-CN.md](../../verification/README.zh-CN.md)）

| 模型                                   | 关键验证性质                                                                                                             |
| :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| `PersistentApproval`（含 `ctx.ui` 桥） | 重启/断线/超时/并发下始终 fail-closed；`(approvalId, targetScope, actorId, canonicalArgsHash)` 绑定不错串                |
| `ChangeSet`                            | `unknown` 必熔断后续依赖步骤；`preimageHash` 失配必转 `rejected`；写步骤绝不自动重放                                     |
| `SchedulerLease`                       | 同一 `(job_id, scheduled_for)` 最多启动一次；租约过期接管后旧 worker（旧 `fencing_token`）无法覆写新运行态或回退看板指针 |

### 故障注入集成测试清单

用 Mock 平台覆盖：

- `429` + `Retry-After`（验证限流桶与只读退避）
- `401`/`403`（验证立刻进 `degraded_auth_required` 禁死循环重试）
- 写请求超时但 Mock 侧实际已写入（验证转 `unknown`、熔断后续步骤、不自动重放、只读核验可解除）
- `dry-run` 后 Mock 侧数据被外部修改（验证 CAS 拒写）
- 同步返回空数组或缺失关键列（验证质量闸门拒切，看板保留上一版并告警）
- 进程强杀后重启（验证 `server_epoch` 递增、`in_flight` 转 `unknown`、只读同步按 `coalesce` 补跑、未过期 `approval` 保留）

---

## 九、分片落地顺序与验收标准

按“先内核与数据链路、后 Agent 接入”拆成 4 个可独立验收的切片：

| 切片                                  | 范围                                                                                                                                                                                                                                        | 出口验收标准                                                                                                                        |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| **Slice 1：健壮内核地基**             | SQLite（WAL）迁移与备份、单实例锁、`server_epoch`、`Principal` + `RBAC` + `audit_logs`、替换 `session-meta.ts`、修复 `submitAction` 跨 slot 搜索、分级 Drain、`check-boundaries.mjs` 扩展规则                                               | 重启后 `seq`/会话状态一致；双开进程启动即拒绝；`pnpm check`/`typecheck`/`test`/`build`/`smoke` 全绿                                 |
| **Slice 2：零 LLM 数据与调度链路**    | `Connector` 舱壁与 `CredentialPort`（先接 ShotGrid + TAPD 只读）、`Dataset` 原子发布、`entity_links`、`Scheduler`（`manual`/`cron` + 租约/`fencing_token`/`misfire`）、一级侧栏视图接入 1 张只读看板 + 数据新鲜度提示                       | 模拟断网/空数组/401 时看板不丢历史数据；强杀后只读任务按策略恢复；零 LLM 调用跑通双平台同步与看板刷新                               |
| **Slice 3：可信写操作与用户扩展骨架** | `Operation`/`ChangeSet` 写状态机（`preimageHash`、`canonicalArgsHash`、`unknown` 熔断）、持久化 `Approval` + `StandingGrant`、最小 `Extension Manifest`（`draft -> validated -> active` + 回滚）并把首个 ShotGrid/TAPD 场景迁移为标准扩展包 | 故障注入下验证 `unknown` 熔断、CAS 拒写和扩展风险“只升不降”；单扩展报错不拖死其他扩展；补齐 3 个 TLA+/Lean 模型并接入 `pnpm formal` |
| **Slice 4：接回 Pi Agent**            | 挂载同一批 `Operation` 作为 Agent 工具、打通 `ctx.ui.confirm` → 持久化审批桥、支持定时任务越权写挂起待审并通知、打通 Agent 起草扩展包 Diff → 人审发布、`findings` 队列接入看板与对话                                                        | 自然语言调用写操作必经服务端真实 Diff 审批；定时任务高风险动作挂起且不阻塞调度器；人 + Agent 能完成一次扩展草稿校验到发布回滚       |

---

## 十、未决决策（评审时需拍板）

1. **主部署形态**：是否确认将“定时同步 + 公共看板”定为 **Team C/S 内网常驻服务**，只把依赖本机 DPAPI/个人登录态的个别动作标为 `local_only`？
2. **ShotGrid 与 TAPD 服务端凭据**：两个平台目前分别能否申请到服务端机器账号 / API Token？是否需要支持 `sudo_as_login` 透传操作人？
3. **Team C/S 认证来源**：优先对接企业 SSO / 反向代理可信头，还是早期先用极简用户表过渡？
4. **首版 `Extension` 晋升范围**：P0 是否只做 **`draft -> active` + 版本回滚**，等多人协同上线后再补 `personal -> project -> team` 晋升审批流？
5. **规则/对账查询表达式选型**：`checks[].queryRef` 首期采用受限 JSON 条件 AST（实现简单、最安全）还是只读受控 SQL 视图（表达力更强、需严格 AST 白名单与 `SQLITE_AUTHORIZER` 限制）？
6. **SQLite 驱动选型**：仓库 `package.json` 要求 Node 24（`>=24 <25`），实施 Slice 1 前需实测确认采用 Node 内置 `node:sqlite` 还是 `better-sqlite3`（目前尚未在仓库内验证兼容性与容器镜像构建）。
