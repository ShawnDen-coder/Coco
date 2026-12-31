# Lody 对话入口与独立 Web 后台：调研记录

**结论：可以共用“定位哪个对象”的约定，不宜让一条链接同时承诺打开浮窗、获得权限和完成写入。** Lody 能从对话打开现成的复杂界面，靠的是已有页面理解受限的目标参数。少数业务需要把结果带回对话时，另有专门的完成机制。

范围：核对 [Lody `cd594e26`](https://github.com/LodyAI/Lody/tree/cd594e262ab74fe05e75c44b649a6389ef3aa1af) 的源码、上游测试和 [Coco `3c11f56`](https://github.com/ShawnDen-coder/Coco/tree/3c11f56)。[Lody 深链接规范][spec] 和 [插件规范][plugin] 都标为草案，以下将规范与实际实现分开。本文是选型证据，不批准或替换 [RFC 0004](../rfc/0004-open-view.md)，不规定 Coco 必须使用哪种 URI。

## 1. 三种看起来相似、行为不同的操作

| 用户看到的入口              | Lody 实际执行                                                                                    | Agent 如何知道结果                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| 普通回答中「添加 MCP 服务」 | 用户点击 `lody://settings/mcp?create=1`，宿主打开设置，再打开添加表单                            | 链接不等待保存，不返回成功。关闭也不代表取消了一次后台事务               |
| Bot 对话中的「配置连接器」  | GenUI 事件调用 `lody.openConnectorSetup`，宿主核实管理权限，用户在应用自己的弹窗里配对或录入凭证 | 连接或配对完成后，Bot 宿主发送一条包含连接标识的文字消息，不回传凭证     |
| 「按这些条件新建定时任务」  | `lody_schedule` 提交待确认提案，用户在对话里检查、修改、确认或忽略                               | 提案以 `proposalId` 标识，重复请求可读取原来的待处理、已创建或已忽略结果 |

[给 Agent 的官方指引][skill]明确区分建议卡片和动作链接，还要求同时写菜单路径，使旧客户端和外部终端也能读懂。配置 MCP 的例子尤其重要：工具可先建立未选中的目录项，再用链接让人完成认证。**工具创建目录项与链接打开编辑器是两步，授权和成功状态分别判断。**

### 追踪一次点击：`lody://settings/mcp?create=1`

1. [共享解析器][parser]识别这是设置目标，得到 `{kind: 'settings', tab: 'mcp', create: true}`。`create` 在这里选择表单初态。没有执行命令，也没有提交表单。
2. [Markdown 渲染器][markdown]把链接变成可点击的应用入口。[上下文开关][context]默认关闭，公开分享、只读内容或无导航宿主时入口不可执行。不需要生成 JSX 或先调用 MCP。
3. [应用内分发器][dispatch]将规范化后的链接发为窗口内事件 `lody:open-session-link`，并不通过操作系统重新启动 Lody。[根路由][root]再次解析，等待工作区目录就绪。未指定工作区时使用当前工作区；明确指定但不可用时提示错误，不换到另一个同名资源。
4. 同工作区的桌面端通过 [useOpenSettings][settings] 打开设置浮层；移动端走整页路由。跨工作区时先记录动作意图，再导航至目标工作区。`appearance` 旧入口能映射到 `preferences`。这说明公开地址不必跟随组件改名。
5. [MCP 设置页][mcp]消费并清除动作意图。`create=1` 打开新建表单；`server=<id>` 等待目录同步后查找并打开编辑器，找不到就留在列表。保存有独立处理函数。**不要把指定对象失效降级成新建，尤其不能换一条记录编辑。**

对比：`lody://schedules?create=1` 在根路由关闭设置并转入 `schedules/new`；[Today][today] 有条件更新固定侧栏，否则进入整页。相同的链接机制可以产生弹窗、侧栏、整页三种体验。

## 2. Lody 实际公开了哪些地址

| 地址族                                                        | 已确认的目标与限制                                                                                                                                                                                                    |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lody://session/<id>?workspace=<id>`                          | 精确会话，包含子会话。旧 `session://` 和旧 `tab` 输入只作兼容。会话加载有 15 秒超时，旧定时器不能清除新请求；不能把此超时套到全部动作上                                                                               |
| `lody://today/<userId>/<YYYY-MM-DD>?workspace=<id>&focus=day` | 成员、日期和工作区，`focus` 可省略或定位节点。检查真实日期和规范编码，支持受信任来源的 HTTPS 对应地址                                                                                                                 |
| `lody://settings/<tab>`                                       | [当前解析表][tabs]共 20 个设置页。`agents` 允许 `create` 或 `config`，`agent-roles` 允许 `create` 或 `role`，`mcp` 允许 `create` 或 `server`，`projects` 支持仓库或机器上的本地项目和指定子页。每个设置页单独限定参数 |
| `lody://schedules`                                            | 列表、`?create=1` 新建编辑器、`?schedule=<id>` 详情。新建和指定已有对象互斥                                                                                                                                           |
| 登录、邀请、导入等桌面入口                                    | 另有[桌面分流规则][desktop]，不能与上述应用资源混用。认证回调与安装通道绑定；不应让 AI 在对话里构造认证回调                                                                                                           |

**参数边界。** 设置和定时任务的解析器先约束原始字符串（最多 8192 个字符），再检查协议、路径、参数名、单值、非空、互斥和各字段语义。拒绝额外命令、令牌、回调 URL 等字段。Today 和会话有各自的规则。不应从“某页面能从侧栏进入”推断“模型能打开它”：在该版本 `lody://settings/plugins` 实测返回 `null`，尽管设置导航有对应页面。

**入口边界。** [桌面主进程][main]处理启动、窗口未就绪及转发；[安装间交接][handoff]只允许指定的可携带目标。例如 Today 能在本安装中打开，却不在该交接函数的可携带列表中。要做对话内点击，无需先做系统协议注册。反过来，从外部网页唤起桌面端会额外涉及安装、默认处理器、冷启动、多窗口和身份选择。

**扩展边界。** Lody 的[插件规范][plugin]描述随应用发布的内部扩展，要求解绑时清理贡献，业务操作仍经过原授权。没有找到让第三方任意声明 `lody://` 路由并获得通用回调的公开契约。Coco 若允许安装的插件扩展目标，需要另外约定目标归属、重名处理、卸载失效和旧链接兼容，不能把已加载插件的全部组件暴露给模型。

## 3. 浮窗和结果回传来自哪里

- [GenUI 宿主能力][caps]是有名称的能力集合，[解释器适配层][guard]限制其在事件回调中调用，禁止渲染期间被动执行。`openToday` 可接收地址或日期，再交回宿主；`openConnectorSetup` 有独立的[严格参数表][schema]，只接收插件、模式、连接和 Bot 标识。它们不是任意执行网页脚本的接口。
- [Bot 宿主][bot]检查管理权、当前工作区和目标 Bot。成功事件来自[连接器弹窗][dialog]，宿主另行构造 `Connected …` 或 `Owner paired …` 消息。这是一个业务专用的回传，不是 `lody://` 的通用返回值。普通 GenUI 还有[下一轮状态摘要][state]，只记录交互后的变化、去重并限制长度；不能拿它当服务端写入凭证。
- [任务提案][proposal]在会话内创建可追踪条目。用户确认时，[保存端][save]重新读取当前配置并以提案 ID 作为新任务 ID，降低双击或重试造成重复创建的风险。`propose` 返回 `pending` 不代表创建完成。这与“让用户自行去编辑某条记录”是不同任务。

## 4. 对独立 Web 后台最有价值的例子：Today 双地址

实际调用上游构造器和解析器，以下两条地址能还原同一成员、日期、工作区和焦点。数据为测试数据：

```text
lody://today/member%3A7/2026-11-03?workspace=space_1&focus=day
https://lody.ai/studio/today?member=member%3A7&date=2026-11-03&workspace=space_1&focus=day
```

[Web 解析器][web]识别可信来源和限定路径，校验参数。[应用适配器][any]去掉仅供网页路由使用的工作区短名，Markdown 将两种地址变成同类入口。换为测试域 `admin.example.org` 后，默认拒绝；在显式可信来源集合中加入该域后才识别。重复日期参数仍被拒绝。**这是同一资源有两种入口的证据，不是 Lody 能嵌入任意后台的证据。**

把这个思路用于独立后台，假设后台已有 `https://admin.example.org/projects/P7/tasks/T42`：

1. 先让系统浏览器能直接打开这条记录。后台负责登录后返回原目标，并按当前用户、租户、项目、记录重新鉴权。没有权限时留在拒绝页，不能自动改用别的账号。
2. 如果 Coco 要识别这类链接，只为明确的 HTTPS 来源和路径建立映射。模型提供受限的资源标识；域名、环境、页面模板来自可信配置。相似域名、陌生路径和外部重定向不获得受信任界面或回传能力。不要让链接参数指定任意 `url`、`callback`、令牌或命令。
3. 后台团队可以独立调整页面内部组件。双方需要约定的只有稳定链接、身份与对象范围，以及**确实需要时**的操作状态。没有浏览器以外的入口时，网页链接仍可直接使用。

## 5. 网页端接入选项

| 方案                                         | 适合什么                                         | 条件和成本                                                                                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 系统浏览器打开 HTTPS                         | 已有后台复杂页面、希望沿用浏览器登录             | Coco 已有 HTTP(S) 外链能力。需要稳定详情页和登录后回跳。浏览器打开、关闭都不能证明保存成功                                                                                                            |
| 独立受限的 Electron 窗口或 `WebContentsView` | 用户必须留在 Coco 附近操作原页面                 | 页面作为独立顶层内容加载，不是聊天 DOM 内的 iframe。需确认后台允许此客户端、登录和弹窗流程兼容。独立会话默认不共享系统浏览器 Cookie；必须隔离权限、下载、新窗口和重定向。不能复用 Coco 主窗口 preload |
| 后台提供可嵌入页面                           | 后台愿意维护精简编辑器，要求它在对话浮层内部显示 | 双方明确允许嵌入；核实 CSP、`X-Frame-Options`、第三方 Cookie 和身份提供方政策。跨源消息仅允许指定来源、窗口和结构。不建议对整个管理站解除防嵌入策略                                                   |
| 由 Coco 插件渲染，后台只提供 API             | 需适配本地工作流、审批、离线展示，或页面禁止嵌入 | 后台仍负责对象权限、并发校验与审计。Coco 要维护专用 UI，适合少数高频流程，无需重做整套管理系统                                                                                                        |

**Coco 当前限制**：[主窗口](../../apps/desktop/main/main.ts)对新窗口、主导航和子框架导航有拦截；[资源协议](../../apps/desktop/main/protocol.ts)仅接受 `coco://app`，生产内容安全策略为 `frame-src 'none'`。现有 [Markdown](../../apps/desktop/renderer/renderers/BlockRegistry.tsx) 和 [本地动作](../../apps/desktop/renderer/lib/actions.ts) 将网页链接交给外部浏览器。直接把后台网址塞进聊天 iframe 行不通。普通外链过滤只是 HTTP(S) 语法检查，不是可信后台白名单。

**登录和隔离**：遵守 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)。远程内容不启用 Node，不暴露本地文件、原始 IPC 或宿主凭证；使用[独立会话分区](https://www.electronjs.org/docs/latest/api/session)，按账号或租户处理登出和清理。如果由 Coco 作为原生 OAuth 客户端发起授权，按 [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252#section-8.12) 使用外部浏览器，公共客户端使用授权码和 PKCE。后台已有网页登录则先验证其原有登录链路，不假设支持嵌入式登录。iframe 另受 [frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors) 和 [X-Frame-Options](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options) 限制；紧耦合窗口使用 [postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage) 时核验精确来源、发送窗口、消息类型和请求归属。

### 如果希望用户保存后 Agent 继续工作

先区分三种证据等级：

- **只打开**：不等结果。对话中只能说“可以在这里编辑”，不能说“已修改”。零后台改造的前提是已有可用地址。
- **刷新数据**：用户点“重新查询”，Coco 用已授权的只读接口获取最新记录和版本。可以回答“当前状态是什么”，不能证明是哪一次操作、谁改的。
- **确认本次操作**：后台在授权上下文中建立有期限的操作记录，绑定用户、租户、对象、动作和请求标识。Coco 本地关联原始会话。网页通知只触发核实；Coco 经授权向后台查回最终状态、对象标识及版本。只在身份和请求匹配且服务端确认后更新原会话一次。关闭、超时、断线显示“未确认”，不自动重试写入；取消需有明确依据。切换账号、重复或迟到通知都不能改写新会话。默认不把表单原文和凭据带回模型。

可选标准：[MCP URL elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation) 支持用户同意后在外部页面完成交互，可选完成通知；同意打开不等于完成。[MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) 由工具声明 `ui://` 资源、宿主获取并隔离渲染，适合专门制作的工具界面，不等于把已有后台网址注册为应用。Coco [现有 MCP Host](../../packages/runtime/src/domain/mcp-host.ts) 初始化时客户端能力为空，当前核对到的是工具发现与调用；两种能力都不能视为已接入。

## 6. 做决定前，拿一个后台页面验证

选一个有详情和编辑入口的测试对象，不传真实凭证。按下面顺序判断：

1. **能否直达？** 已登录、未登录再登录、无权限、错误租户、对象已删除。确认始终打开正确对象或明确拒绝。不能直达则优先补网页稳定入口。
2. **是否必须内嵌？** 如果系统浏览器已满足需求就停在这里。否则核对后台响应头、登录提供方约束、弹窗、上传下载和会话隔离，再决定顶层窗口、专用嵌入页或 API。
3. **是否必须知道本次保存结果？** 只看最新状态可用重新查询。要让 Agent 自动继续，需验证结果查询、取消、超时、双击、旧回调、账号切换和并发修改；没有可靠证据时保持“未确认”。

## 验证记录与空白

- 在临时目录使用 Node 24.22.3、Vitest 3.2.7 和本机已有依赖运行未修改的 Lody [共享测试][tests]（17/17）及[桌面测试][desktoptests]（10/10）。后者注入系统和 Electron 适配器，不代表在真实系统安装、注册或启动了 Lody。
- 额外调用上游解析器，逐一验证 20 个设置页默认地址往返、创建与编辑冲突、重复参数、额外回调参数、Today 双地址及可信来源限制。验证了判断逻辑，未实际打开 Lody UI。
- Coco 定向运行 `pnpm exec vitest run apps/desktop/tests/{actions,protocol,external-url,web-plugin-runtime}.test.ts`（Git Bash），14/14 通过。验证现有边界，不代表新协议已经实现。
- 未提供独立后台的仓库、测试页面、登录方式、嵌入政策及接口。没有访问或修改业务数据，尚不能承诺网页可内嵌、免二次登录或自动回传。

[spec]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/specs/deep-links.zh.md
[plugin]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/specs/plugin-system.zh.md
[skill]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/apps/cli/src/mcp/skills/lody/SKILL.md#L34-L59
[parser]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/shared/src/session-link.ts#L552-L761
[tabs]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/shared/src/session-link.ts#L215-L238
[markdown]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/ai-gui/markdown-renderer.tsx#L2130-L2147
[context]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/ai-gui/session-link-context.tsx#L31-L73
[dispatch]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/lib/session-deep-link.ts#L44-L86
[root]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/routes/__root.tsx#L568-L691
[settings]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/hooks/use-open-settings.ts#L35-L90
[mcp]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/settings/mcp-setting.tsx#L342-L373
[today]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/today/use-open-today.ts#L10-L49
[desktop]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/apps/electron/src/main/deep-link-url.ts#L64-L100
[main]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/apps/electron/src/main/deep-link.ts#L45-L137
[handoff]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/apps/electron/src/main/services/desktop-deep-link-handoff.ts#L8-L44
[caps]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/ai-gui/genui/genui-capabilities.ts#L185-L310
[guard]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/ai-gui/genui/genui-surface.tsx#L251-L275
[schema]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/shared/src/bot-connectors.ts#L99-L110
[bot]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/bot/bot-chat-surface.tsx#L1019-L1075
[dialog]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/bot/connector-setup-dialog.tsx#L260-L329
[state]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/ai-gui/genui/genui-state-feedback.ts#L1-L35
[proposal]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/apps/cli/src/lib/schedules/schedule-proposal.ts#L33-L98
[save]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/components/schedules/schedule-proposal-notice.tsx#L506-L571
[web]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/shared/src/session-link.ts#L140-L213
[any]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/components/src/lib/session-app-url.ts#L162-L178
[tests]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/packages/shared/tests/session-link.test.ts
[desktoptests]: https://github.com/LodyAI/Lody/blob/cd594e262ab74fe05e75c44b649a6389ef3aa1af/scripts/session-deep-links.test.mjs
