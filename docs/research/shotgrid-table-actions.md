# 从查询结果修改 ShotGrid 任务：四个开源项目的源码与实验

给 [RFC 0006](../rfc/0006-table-actions.md) 的设计依据，基线为 [Coco v0.6.0 / c86c85c](https://github.com/ShawnDen-coder/Coco/tree/c86c85cfa2dc594c3ba083edf47c04c92367cf3c)。本文记录调研与建议，未实现表格写入。

**建议先做一条能被用户核对的状态修改，不先建通用 CRUD 框架。** 在最终回答的任务表里，用户能从一条任务打开状态选择器，看到哪条记录、原值和拟改值，批准后看到回查结果。表格只持有草稿，ShotGrid 插件解释字段，Runtime 核实来源和审批。最需要补的是从查询到第一次预览之间的记录身份与原值。

## 四个项目分别解决了哪一段

| 项目与固定版本                                                                                                       | 可借鉴的机制                                             | 在 Coco 里要改变的地方                                                      |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------- |
| [Appsmith / dfa910a](https://github.com/appsmithorg/appsmith/tree/dfa910a92ebcd25abc84d7058594ba99d9eaf72e)          | 区分编辑器当前输入、逐行修改集合、实际保存事件           | 行索引仅用于定位画面；翻页或换快照不能用索引恢复目标                        |
| [React-admin / c197790](https://github.com/marmelab/react-admin/tree/c197790410ba36ca98335babdf8faf436c66b67a)       | 独立管理选择集合，资源适配器执行操作，后台确认后更新缓存 | 按会话与结果集隔离选择；批量提交必须保留逐项结果                            |
| [CopilotKit / 019f143](https://github.com/CopilotKit/CopilotKit/tree/019f143ba2b9b4e061b84427b85dd512de7318ef)       | 建议先预览，等待用户响应；组件销毁时清理上下文           | 不把整张表发给模型；按钮响应、审批决定、远端成功分开记录                    |
| [MCP Apps / 28501ce](https://github.com/modelcontextprotocol/ext-apps/tree/28501ce9f6db6f3adf170915ebdbb2dac6915da3) | 应用专用工具、更新下一轮上下文、视图本地状态互相独立     | 沿用 Coco 现有插件 UI、动作分发与权限检查，不引入 iframe 或第二套工具执行器 |

四个仓库均按提交取源码并比对 Git 文件对象。下文的函数实验只运行列出的源码片段，依赖用本地库或替身；未安装或启动四套完整产品。Appsmith 根许可为 Apache-2.0，React-admin 与 CopilotKit 根许可为 MIT；[MCP Apps 许可](https://github.com/modelcontextprotocol/ext-apps/blob/28501ce9f6db6f3adf170915ebdbb2dac6915da3/LICENSE)说明了许可过渡。本文未引入上游代码或依赖，也未把商业版组件纳入方案。

### 1. Appsmith：输入结束、形成草稿、提交是三件事

[InlineCellEditor](https://github.com/appsmithorg/appsmith/blob/dfa910a92ebcd25abc84d7058594ba99d9eaf72e/app/client/src/widgets/TableWidgetV2/component/cellComponents/InlineCellEditor.tsx#L188-L216) 在失焦、Enter 和 Esc 时处理保存或取消。[TableWidgetV2](https://github.com/appsmithorg/appsmith/blob/dfa910a92ebcd25abc84d7058594ba99d9eaf72e/app/client/src/widgets/TableWidgetV2/widget/index.tsx#L2006-L2078) 先把变化按 `__originalIndex__` 合并进 `transientTableData`，再分别提供逐行删除草稿、批量保存与放弃。[日期字段](https://github.com/appsmithorg/appsmith/blob/dfa910a92ebcd25abc84d7058594ba99d9eaf72e/app/client/src/widgets/TableWidgetV2/widget/index.tsx#L2867-L2896) 还能触发可配置的 `onSubmit`。底层表数据变化时，[组件会清空临时修改](https://github.com/appsmithorg/appsmith/blob/dfa910a92ebcd25abc84d7058594ba99d9eaf72e/app/client/src/widgets/TableWidgetV2/widget/index.tsx#L1066-L1072)。

**实验。** 用 [getUpdatedRows](https://github.com/appsmithorg/appsmith/blob/dfa910a92ebcd25abc84d7058594ba99d9eaf72e/app/client/src/widgets/TableWidgetV2/widget/derived.js#L1099-L1169) 和 Lodash 处理两条显示顺序倒置的记录，给原位置 0、1 各放不同的日期修改。结果分别带回 ID 7、23，各自保留独立 `updatedFields`，按钮列不在 `allFields` 中。这验证了同一份数据内的映射，不证明换页后位置仍指向同一条记录。

**取舍。** Coco 的 Enter 和失焦只结束本地编辑，Esc 撤销当前输入。显式点「预览变更」才请求服务端差异。用稳定的行引用保存修改，只上送变更字段；用户改回原值就移除草稿。首版一次只编辑一行。翻页或刷新前让用户处理未提交草稿，不能静默清空或套到下一页。状态下拉使用项目字段候选值，不能从其他行已出现的状态推导允许范围。

### 2. React-admin：一组 ID 同改一个值，不等于逐行变更计划

[useRecordSelection](https://github.com/marmelab/react-admin/blob/c197790410ba36ca98335babdf8faf436c66b67a/packages/ra-core/src/controller/list/useRecordSelection.ts#L38-L72) 以 `storeKey` 或资源名区分选择状态。[useSelectAll](https://github.com/marmelab/react-admin/blob/c197790410ba36ca98335babdf8faf436c66b67a/packages/ra-core/src/controller/list/useSelectAll.tsx#L62-L101) 会按筛选和排序另查第一页，默认上限 250，达到上限时提示用户。这和全选当前可见页是两种操作。

[useBulkUpdateController](https://github.com/marmelab/react-admin/blob/c197790410ba36ca98335babdf8faf436c66b67a/packages/ra-core/src/controller/button/useBulkUpdateController.tsx#L31-L100) 将选择的 ID 和一份 `data` 交给 `updateMany`。[接口定义](https://github.com/marmelab/react-admin/blob/c197790410ba36ca98335babdf8faf436c66b67a/packages/ra-core/src/types.ts#L215-L234) 中，单条更新带 `previousData`，批量更新的标准入参只有 ID 集合、共享补丁及可选元数据。客户端的旧数据本身不代表后端提供条件写入。[useUpdateMany](https://github.com/marmelab/react-admin/blob/c197790410ba36ca98335babdf8faf436c66b67a/packages/ra-core/src/dataProvider/useUpdateMany.ts#L135-L229) 还涉及详情、列表、无限列表与关联查询等多处缓存。

**实验。** 从 [simple-rest 适配器](https://github.com/marmelab/react-admin/blob/c197790410ba36ca98335babdf8faf436c66b67a/packages/ra-data-simple-rest/src/index.ts#L194-L209) 取 `updateMany`，给 7、23、48 同时设置一个状态。模拟 23 立即失败，7 和 48 延迟完成。整体 Promise 已拒绝时，3 个请求均已发出；随后另外 2 个仍成功。这个结果仅针对该适配器的 `Promise.all` 回退实现，不能推及所有 DataProvider。

**取舍。** 给定两条截止日期分别为 6 月 2 日、6 月 3 日的任务，「全部改为进行中」可以共享意图，「各延期三天」需要分别预览 6 月 5 日、6 月 6 日。最终都要冻结为逐项计划。用户需要看到「已完成 2、失败 1」，而非一个可以重试整批的错误框。Coco 还应区分「结果未知」与「未执行」，两者不能混入失败数。

### 3. CopilotKit：对话中的确认按钮不代表写入已完成

[电子表格示例](https://github.com/CopilotKit/CopilotKit/blob/019f143ba2b9b4e061b84427b85dd512de7318ef/examples/showcases/spreadsheet/src/app/components/SingleSpreadsheet.tsx#L26-L85) 把当前表交给 `useCopilotReadable`，替换建议的处理器本身不执行覆盖，由预览组件调用 `setSpreadsheet`。[PreviewSpreadsheetChanges](https://github.com/CopilotKit/CopilotKit/blob/019f143ba2b9b4e061b84427b85dd512de7318ef/examples/showcases/spreadsheet/src/app/components/PreviewSpreadsheetChanges.tsx#L13-L28) 点击后直接切换本地已提交标记。它展示的是本地状态更新，不是远端写入证明。

单独看 v2 的 [useHumanInTheLoop](https://github.com/CopilotKit/CopilotKit/blob/019f143ba2b9b4e061b84427b85dd512de7318ef/packages/react-core/src/v2/hooks/use-human-in-the-loop.tsx#L17-L110)：仅 `Executing` 阶段提供 `respond`，等待期间可响应中止；[useAgentContext](https://github.com/CopilotKit/CopilotKit/blob/019f143ba2b9b4e061b84427b85dd512de7318ef/packages/react-core/src/v2/hooks/use-agent-context.tsx#L26-L45) 随组件注册和移除上下文。不能把旧示例和 v2 钩子当成一条已集成的生产链路。

**实验。** 用简单 `useRef`、`useCallback` 替身运行 v2 第 17–60 行的响应逻辑。连续响应两次，第一次生效；另一次等待被 AbortSignal 取消后，迟到的响应没有复活原请求。未验证 React 组件重挂载或跨进程恢复。

**取舍。** 供 AI 理解「这几条」的选择范围应在发送消息时冻结，明确显示来自哪张表、多少条。用户随后切换会话、改选或关闭表格，不改变已发请求的目标。只传受限摘要和由 Runtime 解析的短期引用，不把整页业务数据、未提交草稿或凭据隐式塞入模型上下文。真正的提交状态依赖持久化动作回执，不依赖按钮的本地状态。

### 4. MCP Apps：区分界面动作、模型上下文与授权

[2026-01-26 版规范](https://github.com/modelcontextprotocol/ext-apps/blob/28501ce9f6db6f3adf170915ebdbb2dac6915da3/specification/2026-01-26/apps.mdx#L397-L401) 规定哪些工具对模型可见、哪些能由应用调用。[更新模型上下文](https://github.com/modelcontextprotocol/ext-apps/blob/28501ce9f6db6f3adf170915ebdbb2dac6915da3/specification/2026-01-26/apps.mdx#L1093-L1102) 可以延迟到下一轮；连续更新优先使用最后一次。另看该提交主机示例的 [onupdatemodelcontext 与 onsetviewstate](https://github.com/modelcontextprotocol/ext-apps/blob/28501ce9f6db6f3adf170915ebdbb2dac6915da3/examples/basic-host/src/implementation.ts#L461-L478)，仅供视图恢复的状态与模型上下文各自处理。此处区分已发布规范与仓库示例。

**实验。** 对 [两个可见性辅助函数](https://github.com/modelcontextprotocol/ext-apps/blob/28501ce9f6db6f3adf170915ebdbb2dac6915da3/src/app-bridge.ts#L207-L227) 传入未声明、仅模型、仅应用、双方、空数组五种值。只有两个单元素列表分别命中对应的 `Only` 判断。未声明、双方和空数组均返回两个 `false`，不能据此推导调用已经获准。未运行完整 MCP 主机。

**取舍。** 选择候选人、加载字段约束和刷新记录不必唤起模型。界面操作走现有宿主动作通道，Runtime 独立核实身份、工具归属和有效风险。无需把 MCP Apps 的传输或沙箱引入本轮方案。隐藏模型工具不能代替审批。

## 回到 Coco：接入点和缺口

| 环节       | 当前源码证据                                                                                                                                                                       | 建议                                                                                                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 快照生成   | `packages/runtime/src/bridge/plugin-tools.ts:281–334,423–434`，直连读和 `cli_call` 读汇入同一结果包装逻辑。`domain/data-snapshots.ts:64–152` 保存会话、调用、载荷及过期时间        | 在真实调用返回时绑定来源，不从历史消息、标题、`uiHint` 或模型提供的行还原写权限。没有绑定就只读                                                                                             |
| 目标范围   | `packages/plugin-shotgrid/src/server/queries.ts:54–72` 把项目条件并入筛选；`server/mutations.ts:32–65` 的更新入参没有项目条件                                                      | 在查询时单独保留可信项目范围。首次预览与批准后均复核项目归属及连接。不要把 `projectId` 塞到 `update.data` 中                                                                                |
| 身份       | `bridge/plugin-tools.ts:67–75` 的读工具使用受限主体，`domain/auth.ts:22–31` 的本地桌面主体不同；`server/auth.ts:90–125` 本地连接共享 `local`，团队连接按人隔离                     | 不能简单要求读工具的 `actorId` 等于操作者；也不能仅凭本地连接共用就放行。绑定会话归属，独立检验实际写入主体与目标。无法确认同一连接时重新查询                                               |
| 表格渲染   | `apps/desktop/renderer/genui/display-components.tsx:164–214` 可退回内联行；`renderers/data-views.tsx:46–94` 新请求期间保留上次的页                                                 | 仅当当前 `dataRef`、偏移和页大小与成功加载的页匹配时开放操作。上一页残留、纯内联、生成中、过程卡片、过期数据全部只读                                                                        |
| 动作与审批 | `renderer/lib/actions.ts:63–95` 有前端拦截；`packages/runtime/src/rpc/routes/chat.ts:90–113` 接收动作；`domain/ui-action-execution.ts:75–162,194–265` 负责去重、预览、审批和变更集 | 给表格动作增加一次服务端解析：从受信行引用和动作键得到操作、目标与合法参数。批准重入也要重新校验，不能信任浏览器回传的 ID。复用 `action.runUi` 的执行器，不经 `plugin.invokeOperation` 直写 |
| 写后刷新   | `domain/ui-action-execution.ts:271–306` 在成功后可能再次预览获取哈希并发出失效事件；`domain/context-receipts.ts:52–77` 按会话和实体合并未消费摘要                                  | 预览不是最新行。回查成功后只更新当前视图，保留历史快照。若字段影响筛选或排序，标记列表需重查；回查失败不能让用户重复写入                                                                    |
| 未知结果   | `domain/ui-actions.ts:136–178` 要求操作提供 `verify`，而 ShotGrid 的 `declareMutations` 没有该实现                                                                                 | 提供「查看服务器当前值」而非直接承诺能自动核销。即使当前值相同也不能证明是哪次操作写入。未确认前禁止自动重试                                                                                |

### Runtime 离线实验

在 `c86c85c` 的临时 Vitest 用例中，复用 `packages/runtime/tests/shotgrid-integration.test.ts` 的合成站点和 CLI 替身，接上真实 `createUiActionRegistry`、审批与 ChangeSet、内存数据库。以 `Task/7` 改状态为例，首次提交后复用待审批动作，批准后并发提交同一请求两次。没有调用真实 CLI 写入。

| 输入时序                                                   | 首个执行结果 | 并发重复请求 | 模拟预演次数 | 模拟写入次数 |
| ---------------------------------------------------------- | ------------ | ------------ | -----------: | -----------: |
| 第一次预演前，原值已经变化；未提供表格基线，批准了最新差异 | `applied`    | `pending`    |            4 |            1 |
| 正常批准                                                   | `applied`    | `pending`    |            4 |            1 |
| 批准后，状态改变                                           | `conflict`   | `pending`    |            2 |            0 |
| 批准后，站点改变                                           | `conflict`   | `pending`    |            2 |            0 |
| CLI 模拟退出码 7                                           | `unknown`    | `pending`    |            3 |            1 |

- 第一行说明当前动作知道**预演时**的旧值，不知道用户**看表时**的旧值。需要把查询原值与首次差异的 `observed` 另做一次比较。快照的内容哈希不能替代操作的 `preimageHash`。现有复核也不保证最后一次读到实际写入之间的远端原子性。
- 同一次提交拿到 `pending` 应订阅或读取原动作结果，不生成新 ID 重发。最后一行额外验证了同动作重放仍是 `unknown`，直接 `verifyUnknown` 会提示该操作不支持只读核实。
- 成功样本的四次预演分布在初次预览、批准重入、派发前复核、成功后尝试获取新哈希。以上是当前实现的调用计数，不是线上耗时。批量设计需先测成本，不要为减少调用而移除审批后复核。
- 运行结果：Runtime 14 项（13 项既有测试及一个含五个时序的临时实验），桌面 jsdom 26 项通过。临时实验已移除。未运行真实 ShotGrid、真实 AI 会话或尚未开发的交互表格。

## 最小接口与验收边界

调用草图，尚非 SDK：

```ts
// 行引用从成功加载的快照页获取，不能从展示列拼接。
await submitRowAction({ dataRef, rowRef, actionKey: "changeStatus", value: "ip", actionId });
// needs_approval：展示服务端差异；用户批准后，以同一个 actionId 继续执行。
// conflict：保留草稿，展示查询原值与最新值；用户重新决定后创建新动作。
```

第一步只需插件声明「哪个查询的哪些记录支持哪个动作」及其编辑器。Runtime 在服务端把此次输入映射到已注册的操作。模型继续输出已有 `DataTable`，不增加可由模型填写的命令、权限或回调。新能力可选，旧 JS 插件、旧快照及未声明动作的表格保持现状。

**第一条验收路径：** 从最终答案打开一条 Task 的状态编辑器 → 改值但不写 → 核对任务、项目、站点及新旧状态 → 批准一次 → 原行回查并恢复焦点。另测翻页迟到、引用跨会话、连接变更、插件停用、原值冲突、取消和结果未知。默认不开放任意字段或删除。

**批量是下一项协议决策。** `domain/ui-action-execution.ts:232–268` 当前每个 UI 动作只建一个 `apply` 步骤。`domain/changesets.ts:366–375,393–495` 能运行多步，但这里仅在单步时传入该步参数哈希；遇到旧值冲突会拒绝该步并继续循环，遇到未知结果才停止。不能把多次单条调用包装成一次完整批量审批。应先冻结目标清单、每条原值和拟改值，并明确批准范围、分批上限和停止规则。当前 ShotGrid 预览还限制 20 项和序列化长度 1150（`server/mutations.ts:158–176`）。建议首版批量只选当前页，任一冲突或未知即停止未派发项，清楚列出已成功、已拒绝、待核实与未执行，绝不承诺整批回滚。
