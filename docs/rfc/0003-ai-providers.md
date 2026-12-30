# RFC 0003：AI 提供方、模型选择与用量

**状态：部分实施。已接入多家密钥、OpenRouter 授权和 ChatGPT 本地登录。ChatGPT 仅完成隔离验证，线上权益与分发资格待核实。** 基线：Coco `7b84438`，Pi SDK 与 pi-ai `1.12.0`，Lody Electron `0.116.1`。本稿描述目标行为，不代表 Coco 已获得任何账号的授权。

## 用户要完成的事

美术项目经理在处理评审、查询进度或整理交付风险前，要能回答三个问题：**这次用哪个账号和模型？会消耗什么？受限后能否保留工作？**

- 设置只管理连接。一个连接代表一个明确的账号或密钥和一种计费方式。登录不是选择模型，也不改变现有对话。
- 输入框只管理当前对话。模型、推理强度和计费来源一起可见，默认值只在新建对话时读取。
- 用量按来源展示。提供方报告的额度、账户余额、这段对话的上下文占用、本机记录的 Token 是四种不同的量。
- 仍由 Pi 执行工具、管理对话和调用模型。不安装 Codex CLI，不用 ACP 代替模型接口。WorkBuddy 在第三方推理能否使用个人积分得到官方确认前，不显示可连接入口。

## 1. 照 Lody 客户端做页面

参考本机安装包的版本与界面文案，并核对 [Lody 同版本源码](https://github.com/LodyAI/Lody/tree/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components)。采用它的桌面布局和操作顺序，不引入 Lody 的组件库、机器管理、Agent 安装或远程认证。

### 设置 → AI 提供方

保留 `SettingsDialog` 的左侧导航和关闭按钮。右侧由 `ProvidersPane.tsx` 渲染，标题右侧留出关闭按钮的位置。**没有连接时直接展示可添加的图标按钮；有连接时只显示已添加的记录**，包括失效的记录。不要把整个目录摊成一排排未配置表单。

```text
AI 提供方                                      ＋ 添加提供方

还没有连接 AI 提供方。
〔图标  ChatGPT 套餐〕 〔图标  DeepSeek API〕
```

```text
AI 提供方                                      ＋ 添加提供方
╭────────────────────────────────────────────────────────╮
│  图标  ChatGPT 套餐                                  …  │
│        工作区名称 · 已登录                              │
│        管理用量 ↗                                      │
│  ────────────────────────────────────────────────────  │
│  图标  DeepSeek API                                  …  │
│        API 密钥 · 按量付费                              │
│        账户余额 ¥36.80 · 14:20 更新                     │
╰────────────────────────────────────────────────────────╯
```

上图是模拟数据。工作区只在身份已验证且有可靠名称时显示。余额查询未成功就不显示金额。ChatGPT 路径未通过第 3 节验收时不在正式目录展示。

- 沿用 Lody [空态与列表](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components/settings/machine-detail-pane.tsx#L322-L346)、[提供方行](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components/settings/provider-row.tsx#L46-L107) 和 [用量摘要](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components/settings/provider-usage-summary.tsx#L98-L143)。一张 `coco-surface-card`，行间内缩细线。左右 16 px、上下 8 px，24 px 图标位中放 16 px 的 `ProviderIcon`，图文间距 10 px。用量另起一行左缩进 50 px，不挤压名称。窄窗先换行用量，保留菜单。
- `ProviderIcon` 传 `openai` 或 `deepseek`，删除现有 `DeepSeekLogo` 的重复绘制。图标只表达品牌，**不能**依据图标相同合并连接。列表有文字时图标隐藏于辅助技术。官方登录按钮另按品牌规范处理。
- 点击行主体编辑；右侧独立的「…」提供「刷新模型与用量」「断开连接」。刷新时只替换当前行的菜单图标，失败保留上次成功结果和时间。断开前说明受影响的对话和默认模型，不删除历史，不取消外部订阅。移除结果不明时显示「重新检查」，不冒充成功。
- 加载中不闪现未连接空态。无法读取连接时就地重试。失效、权限不足、已达上限在原行显示原因和恢复动作，不用单一红点代替说明。

### 添加与编辑

套用 Lody 的 [左侧选择、右侧表单](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components/settings/agent-config-dialog.tsx#L2681-L2759) 和 [连接管理](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components/settings/lody-agent-connections.tsx#L125-L254)。Coco 只需一个设置弹层：添加时在原弹层内切换内容，借用左栏展示提供方目录，右侧显示所选表单；窄窗按「目录 → 表单」前进。点空态图标直接预选，编辑时锁定连接类型。返回或 Esc 逐级退回，恢复焦点、搜索和滚动位置；不要保留未提交的密钥。仅两项时不用搜索，达到 6 项再显示。

| 入口         | 依次显示                                                                                            | 成功后                                                           |
| ------------ | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| ChatGPT 套餐 | 「使用套餐或点数，取决于你在 ChatGPT 设置的权限」→ `Continue with ChatGPT` → 等待系统浏览器，可取消 | 校验身份和授权，读取账号模型；显示「选择模型」或明确的空目录原因 |
| DeepSeek API | 「按量付费」→ 密钥输入 →「验证并保存」                                                              | 用非推理接口验证；显示模型与可获取的余额。换密钥失败保留旧连接   |
| 编辑连接     | 身份、计费方式、用量来源与更新时间、模型列表、重新授权或更换密钥                                    | 允许明确指定一个模型为新对话默认；可清除默认值                   |

取消、超时、拒绝授权、系统密钥环不可用都留在原表单。登录成功但目录加载失败时只重试目录，不要求再次登录。无可用模型时仍可管理连接。验证不能用一条隐形对话来测试。

### 输入框与侧栏

沿用 Lody [桌面运行配置菜单](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components/sessions/desktop-run-config-menu.tsx#L615-L632) 和 [用量浮层](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/components/sessions/session-usage-popover.tsx#L80-L136)。下面的名称仅示意，不承诺账号能访问特定模型。

```text
〔图标  模型名称 · 中  ⌄〕     ◔ 上下文 32%                ↑
使用 ChatGPT 套餐 · 管理用量 ↗

  模型             当前模型  ›   按连接分组，显示套餐 / 按量付费
  推理强度               中  ›   只列当前模型实际支持的档位
  ──────────────────────────
  设为新对话默认
  管理 AI 提供方…
```

- 只有一个模型入口，不并排放提供方、模型、推理三个选择框。候选达到 [6 项](https://github.com/LodyAI/Lody/blob/bce3fc56b45ee040e18e56eec6b35904758fe1ec/packages/components/src/lib/fuzzy-option-filter.ts#L20-L28) 时固定顶部搜索；当前项打勾。菜单可键盘操作，关闭返回触发按钮。无连接时同一位置显示「连接 AI 提供方」。侧栏保留 Coco 与设置，只有当前连接需要处理时显示警告并直达该行，不另设账户仪表盘。
- 订阅旁显示「使用 ChatGPT 套餐」和「管理用量」；DeepSeek 旁持续显示「按量付费」。切换到其他连接必须先确认，提示下次发送会把必要的历史、工具结果和附件内容交给新提供方。允许改为新对话以免带入历史。取消时选择与草稿都不变。
- 一次切换只影响当前对话。新对话默认保存的是连接、模型与推理强度，设为付费默认另行确认。默认已失效时保留原名并提示重选。创建、恢复、添加连接和刷新目录都不选第一个可用模型。
- 生成、待审批或有未消费的队列时禁止换模型。可停止并保留草稿，显式处理原队列后切换。遇到额度限制提示「ChatGPT 使用量已达上限。草稿已保留。」主操作「管理用量」，次操作「换模型」。解除暂停或换模型都不重发。已经执行的 ShotGrid 操作保留原回执，结果未知时先核对。

## 2. 用量的可信来源

| 信息             | 来源与展示规则                                                                                                                                                                                             | 何时更新                                                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChatGPT 计划     | 首期链接到 [ChatGPT 用量设置](https://chatgpt.com/settings/usage)。没有核实可供此授权读取的精确额度接口。不能套用 Codex App Server 的 `account/rateLimits/read`，也不抓取网页                              | 明确的限制信号立即暂停该作用域。未提供重置时间就不倒计时；用户检查后主动解除暂停，下一次发送再验证                                                |
| 可报告窗口的订阅 | 保留原窗口名称、账户/工作区/应用/模型范围、周期、已用比例、可选重置时间。设置行写「剩余」，相邻两条为一组，低于或等于 20% 用警示色并写明数值。只在分母、范围明确时换算                                     | 只对支持读取的连接刷新。到达重置时刻使快照失效，不直接改为 100%                                                                                   |
| DeepSeek 余额    | [GET /user/balance](https://api-docs.deepseek.com/zh-cn/api/get-user-balance) 的 `is_available` 和 `balance_infos[]`；保留原币种与十进制字符串。概要显示总余额，详情分别列赠金和充值，不重复相加或合并币种 | 验证、打开详情、窗口重新可见或手动刷新。自动刷新只处理可见记录，建议 5 分钟内复用快照，同连接合并并发。失败标「上次查询」「已过期」或「暂不可用」 |
| 上下文           | Pi `session.getContextUsage()`，只代表当前上下文窗口，不是账户额度。压缩时优先展示压缩状态                                                                                                                 | 会话快照及完成一次模型响应或压缩时更新                                                                                                            |
| 本机用量         | 使用 Pi 返回的实际 usage；仅本对话汇总优先 `getSessionStats()`。跨对话按连接汇总时按唯一响应去重，区分输入、输出与缓存；缺数据标「记录不完整」                                                             | 按模型响应记，不按聊天轮数或流式片段记。失败或取消后也可能有已报告用量。没有凭证归属的历史不算到新账号                                            |

输入区紧凑指示器按「正在压缩 → 上下文已用 → 有效的 5 小时窗口已用 → 最长有效窗口已用」选一个，标签明确范围。无数据就隐藏环形百分比，管理入口仍在。详情从长周期到短周期展示所有适用窗口、实际重置时间和数据时间。若只有余额，只显示金额。过期快照不冒充实时数据，旧成功结果不能清除更新的阻断状态。

首期不显示估计消费金额或「还能发送多少条」。DeepSeek [价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)受模型、缓存、时段等影响。Pi 估算成本不是提供方账单，账户余额差也可能包含其他客户端的消耗。Coco 能保证不自动换付费来源，**不能替用户关闭提供方内已授权的额外点数消费**。

## 3. 接入可行性与发布条件

### ChatGPT 套餐不等于 Codex 专用通道

Pi 的 `openai-codex` 是 OAuth 专用，目标是 ChatGPT `backend-api`。OpenAI 的[第三方套餐推理文档](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)明确要求公开的 `/v1/responses`，不能用该授权访问 `backend-api`。因此优先验证 **Pi `openai` 的 ChatGPT OAuth**，不把它命名为「Codex 已连接」。只有签入后账号目录实际返回并且 Pi 支持的 Codex 模型才列出。若目标是特定 Codex 权益而目录不含它，结论是未满足，不用付费 Key 补齐。

发布前需逐项通过：

1. 按 [开放源代码与本地应用指引](https://developers.openai.com/siwc/token-sharing-open-source)确认 Coco 的分发、许可和商业模式适用。付费或远程托管按官方要求另行办理。不能从 SDK 内置支持推断已获资格。
2. 以 Coco 身份由系统浏览器授权，稳定的随机主机 ID，按已验证用户和工作区复用注册。按[登录规范](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)校验回调、PKCE、state、ID token 签名、签发者、受众、到期与 nonce，核验 `chatgpt.tokens.use.direct`。身份授权不代表套餐授权。按[会话规范](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)处理轮换与注销撤销。
3. 本机 `pi-ai/dist/auth/oauth/openai-chatgpt.js` 支持 `agentName`、`getDeviceId`，但此版登录流程仅检查 ID token 存在，不足以证明上述身份校验和注册复用。优先找满足规范的 Pi 版本或官方授权组件。若仍有缺口，仅隔离授权适配，使用成熟的身份校验库；不要在 Renderer 补认证，也不要把缺失校验当作已完成。
4. 同一授权读取 `GET /v1/models`，取 `visibility=list`，保留顺序和 `display_name`，以 `slug` 对齐 Pi，取可执行交集。模型目录与密钥计费路径绑定，不能让 `OPENAI_API_KEY` 或自定义端点接替。Pi 静态模型目录不是账号权限。
5. 验证 `store:false`、`stream:true`，支持 Coco 工具声明、调用、回传和多轮续答。本机 Pi 低层离线样例将一个工具放在顶层 `tools`，而[预览限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)要求命名空间或 `additional_tools`。必须用真实 `createAgentSession` 路径、模拟传输先复核，再经授权做最小在线测试。只收到 HTTP 200 不能算成功，需处理流内 `response.failed` 和终态。
6. 遵守[界面规范](https://developers.openai.com/siwc/ui-ux-guidelines)及[错误恢复规则](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)。不能获取稳定错误码时显示「请求受限」，不从自然语言猜额度或重置时间。

### DeepSeek 与 WorkBuddy

- DeepSeek：保留现有 `deepseek.enc` 与 Pi `setRuntimeApiKey`。用[模型目录](https://api-docs.deepseek.com/zh-cn/api/list-models)和 Pi 能力交集限制模型与档位；模型和余额查询独立处理。按[官方错误码](https://api-docs.deepseek.com/zh-cn/quick_start/error_codes)区分 401 密钥问题、402 余额不足、429 请求过快。余额接口失败不等于密钥无效。
- ChatGPT：明确 `subscription_sharing_usage_limit_exceeded` 才按上限处理；授权失效、工作区不允许、能力不支持、服务暂不可用分开提示。普通 429 不等于套餐耗尽。503 保留凭证，不跨源重试。
- WorkBuddy：[认证说明](https://www.workbuddy.ai/docs/zh/cli/iam)与[积分说明](https://www.workbuddy.ai/docs/zh/workbuddy/pricing)不能证明第三方推理共享个人积分。需要官方授权方式、推理接口、扣费归属、额度状态四项证据；只有 ACP 时作为外部 Agent 另议。

## 4. 一份连接状态，一条发送路径

首期每个 Pi Provider 最多一个活动身份。不同提供方可共存。同一 Provider 多账号、同一 `openai` 同时挂 Key 与 OAuth 都暂缓；Pi `CredentialStore` 以 provider ID 为键，不能在并发会话间替换全局凭证来模拟多账号。

| 责任       | 现有落点与变化                                                                                                                                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 凭证持久化 | `apps/desktop/main/credentials.ts` 持有 `safeStorage`，串行原子写入。主进程与 Utility 的私有消息只允许已批准的提供方和操作，系统浏览器只打开授权流程生成的可信 HTTPS 地址。不能通过通用 `open_url` 接受任意回调。禁止记录 OAuth URL、令牌、请求头或带凭证的异常对象                            |
| 认证与目录 | `packages/runtime/src/providers.ts` 维护一份批准的连接方案，指定 Pi Provider、认证、计费、探测能力与端点。`runtime.ts` 注入适配 Pi 的 `CredentialStore`，不让 OAuth 落到明文 `auth.json`。Pi 负责可复用的认证、刷新、模型查询和推理。Coco 只负责资格限制、选择和状态投影，不建第二个模型注册表 |
| 选择与执行 | `bridge/index.ts`、`bridge/session-runtime.ts`：同一选择校验用于建会话、恢复、选模、发送和队列消费。Pi 负责物理模型、推理档位和 JSONL；Coco 保存新对话默认、连接归属和版本，不复制会话历史                                                                                                     |
| 用量       | Runtime 负责按连接读取余额、归并窗口与限制状态，复用 Pi 会话统计。必要时在现有 SQLite 加本地用量索引，不存提示词、工具结果或密钥。首期可只做当前对话，避免建立第二份原始账本                                                                                                                   |
| 视图       | `rpc/routes/model.ts`、`rpc/schemas/chat.ts` 输出非敏感快照。`useCoco`、`coco-state` 共享已确认的连接、模型、用量和默认项。设置、输入框、侧栏只保留本地交互状态。输入的新 Key 短暂存在表单里，提交或退出清空；已保存 Key 与 OAuth 令牌永不回传                                                 |

### 关键数据与接口

- **连接**：`connectionId`（本机不透明 ID）、`providerId`、`authKind`、`billingKind`、`revision`、可选脱敏账号标签。凭证、模型目录、限制状态分别表达：已保存不等于已验证，已登录不等于模型可用，额度未知不等于已用完。正常令牌轮换不换身份；换账号或无法证明同一身份的换 Key 生成新连接，旧会话须确认重新绑定。
- **选择**：`connectionId + modelId + thinkingLevel`。会话另有 `selectionRevision`。模型目录按连接关联能力和不可选原因。复用 Pi 支持的档位及 `session.getAvailableThinkingLevels()`，不把所有模型套入同一枚举。当前 RPC 漏掉 `max`；只在端到端支持时开放。选模后回传 Pi 实际档位，不伪造选中值。
- **用量**：`connectionId + scope + source + observedAt + staleAt`，附可选的 `windows[]`、`balances[]` 或本地统计。窗口包含 ID、标签、可选周期和重置时间；数值缺失不填 0。序列化前统一时间单位。已达上限是独立的发送限制，不能靠删缓存解除。
- **通信**：沿用 `provider.list/setApiKey/logout`、`model.list/select`。新增可取消的登录尝试、刷新和设置默认值操作。登录只返回尝试 ID 与状态，取消按 ID 匹配。`model.select` 明确会话 ID、目标连接、模型、档位、预期版本；切换计费来源由 Runtime 校验确认绑定的会话与目标，不仅靠 UI 弹窗。事件只通知版本失效，重新读取快照；写操作断线不自动重发。
- **兼容**：桌面端与内嵌 Runtime 一起发布。原 `deepseek` 参数仅在能唯一解析旧连接时兼容；同步更新 `ProvidersPane`、`Composer`、`ChatView`、`Sidebar`、`useCoco` 与测试。保留原 Provider ID、模型 ID 和 JSONL；删除仅限 DeepSeek 的字面量判断，不改插件协议。默认值只在 Runtime 持久化，不与 Renderer 偏好双写。

### 不能被并发打破的规则

1. **同一请求只用用户确认的来源。** 去掉 `syncModelAfterAuthChange()` 遍历会话选首项和 `createSessionSlot()` 继承上一个模型。挂载前解析历史选择，向 Pi 显式传可用模型；无法解析时允许只读历史，禁止把 Pi 的 fallback 当成选择。用户确认前，不允许自动压缩、标题生成、插件触发的对话等旁路发出收费请求。无法约束的自动推理功能先关闭。
2. **选择与发送串行。** 沿用 `withQueueLock`，先查 `clientRequestId` 幂等结果，再核对选择版本、连接身份与真实认证来源。排队时绑定版本，真正执行前再检查；变更后暂停。并发断开先禁止新调用，处理在途请求和审批，不能承诺追回已发出的调用。切换前还要验证目标能否承接历史附件和上下文，不能静默丢数据。
3. **迟到结果不能恢复已断开的连接。** 实现 Pi `CredentialStore.read/list/modify/delete`，按 Provider 互斥；`modify` 返回 `undefined` 表示不改动，不等于删除。会话取消、登出和异步查询用尝试 ID/连接版本拒绝旧回调。令牌轮换要落盘再确认，退出等待 `dispose()`、待写凭证与 Main `flush()`。远端撤销失败也要阻止本机继续发送，说明如何到提供方撤销。
4. **不会通过隐式配置改变计费。** 桌面启动目前按 `deepseek.enc ?? 环境变量` 取 Key。断开后防止重启从环境复活；既有环境 Key 仅显式临时启用。按现有安全基线剥离环境密钥，拒绝未经批准的 `models.json` 端点覆盖。系统加密不可用时拒绝持久化。普通工具和插件不接收认证字段；同进程可信插件不是安全沙箱。

## 5. 可独立验收的实施顺序

| 阶段                     | 先写失败用例，再交付                                                      | 通过条件                                                                                                |
| ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A · 保护旧对话           | 测试新建、恢复、断开、默认失效、选模与发送竞争；先用 DeepSeek 和假订阅    | 原加密文件可读，旧会话保留，跨来源请求为零，重复请求只执行一次                                          |
| B · Lody 布局与 DeepSeek | 用现有 React 组件和 `ProviderIcon` 改设置页、输入框；模拟余额、目录和限速 | 空态→配置→刷新→断开；键盘与窄窗可用；402 和 429 不混淆；换 Key 失败保留原连接                           |
| C · ChatGPT 准入验证     | 临时资料目录测试 OAuth、工具声明与流内失败；经单独许可再登录并做最小推理  | 第 3 节全部通过才开放。取消与注销竞态、刷新后重启、无权工作区、工具回传、具体模型资格和扣费归属都有证据 |
| D · 额度及恢复           | 可控时钟、模拟多窗口与过期余额、登录失效、运行中断开、审批与队列重放      | 无官方数字不出现进度条；无跨连接泄漏、自动重试业务写入或重复计数；验证真实 Electron 入口                |

**设计阶段证据边界**：本机隔离目录、空凭证与禁网探针中，`openai-codex` 静态模型 11 个、未登录可用 0 个；DeepSeek 静态 2 个，注入假 Key 后可用 2 个，未发生网络请求。这证明 Pi 的可用列表不能充当验证成功。低层请求构造探针在传输前中止。没有真实账号、额度或账单验证，没有启动 Lody 登录、操作用户会话或迁移用户数据。视觉验收需在实现时对照同版本客户端实窗，不以源码阅读代替截图比对。

## 实施验证记录

- 已上线到当前工作分支：设置中的 DeepSeek 验证、余额和目录刷新、输入框模型和推理强度、显式新对话默认值、历史连接复核、401 / 402 / 429 分类。目录按品牌展示，进入后选择认证方式、地区或版本。OpenRouter 授权生成按量密钥，ChatGPT 使用独立订阅凭证。默认对话与自动标题模型在设置中单独确认。余额按用户操作刷新，尚未做后台定时刷新。旧密钥可读；新保存的密钥和随机连接 ID 一起加密。无绑定的旧会话需主动重选一次。只有 `pnpm dev` 接受环境密钥。
- `packages/runtime/tests/chatgpt-contract.test.ts` 使用内存里的模拟 OAuth 身份、真实 Pi 会话、模拟 Responses 流。启用 Pi 现有的 `supportsAdditionalTools` 与 `supportsMidConvoSystemMessages` 并关闭 `supportsToolSearch` 后，Pi 通过 `additional_tools` 声明工具，读取隔离目录的样例文件并回传结果。第二次请求返回 HTTP 200 和流内 `response.failed`，Pi 正确判错。未修改 SDK。
- Pi 1.12 的 OpenAI 首次登录流程不保留用于身份校验的 ID Token。Coco 因此按公开协议完成注册、PKCE、回调和签名验证，再由 Pi 负责令牌刷新及推理。主进程通过系统安全存储保存 `chatgpt.enc`。每次登录创建连接 ID，刷新保留 ID。退出清除令牌，保留主机 ID、账号与工作区的注册关系。
- `chatgpt-login.test.ts` 使用真实回环 HTTP、测试签名、模拟 OpenAI 传输及 Pi 会话，覆盖账号目录、取消、拒绝授权、刷新轮换和撤销。Electron 测试在打开外部浏览器前截获请求，只验证授权入口、系统加密和取消。以上不证明在线授权、模型资格、扣费来源或分发准入。
- 复核 Pi 其余 OAuth 声明：`openai-codex` 不是此授权的推理通道；Google AI Ultra 需要匹配的桌面 OAuth 客户端；Anthropic、GitHub Copilot、Kimi、Meta、xAI 和 Radius 的内置流程使用特定客户端注册或网关。尚未确认 Coco 能以自己的身份使用这些注册，不导入其他应用凭证。
