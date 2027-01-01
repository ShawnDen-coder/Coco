# Resource 架构审查：业务系统改了字段，Coco 怎么办？

基线：`origin/master`，v0.7.0，`9d7636c`。面向维护 Runtime 和编写插件的开发者。本文审查 [RFC 0007](../rfc/0007-resource-workspace.md) 的现有实现，下面的动态 API 和模块划分是建议，尚未发布。

**建议保留静态动作，按当前连接和项目动态取得字段与实体，先在 Runtime 内拆职责，不急着建新包。** 管理员新增一列，用户刷新字段列表就应能发现它；用户正在调整别的日期，不应该丢掉草稿。若管理员把这个日期字段改成了另一种含义，即使显示的值没变，旧批准也不能继续执行。

## 1. 从一次实际使用看边界

**今天会怎样？** ShotGrid 插件的普通 `entities / explain / find` 可以按现有参数查询新增实体和字段，前提是 CLI 和当前账号能访问它们。Resource V1 没有自动同步机制。它在插件激活时读取固定声明：新列不会自动出现，新实体不会自动注册。实测缺失值、类型错误、未声明可空的 `null` 都会被投影略去；缺失动作依赖时连 `rowRef` 也没有，调用者无法从结果区分原因。包含 65 个字段的静态声明直接被拒绝。建议动态页另返回有限的只读原因，例如「需要重新查询」「字段规则变化」，不披露无权查看的字段名或值。

**建议的行为：** 用户在项目 A 选中两条任务，准备把截止日期从 12 日改到 17 日。此时管理员调整了业务系统的 Schema（实体、字段和它们的规则）。

| 发生了什么                                               | 下一次打开或刷新                                                               | 已有工作区、提案和提交                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| 增加「备注」列                                           | 在获准的可选列中发现。用户选择后重新查询，不给旧行补造值                       | 日期草稿、提案和预览不受影响；新列默认不发给模型，不可写                                             |
| 启用自定义实体                                           | 出现在当前范围的可发现目录。能验证查询范围、行类型和字段权限时，才提供只读列表 | 不继承同名实体的动作、审批或草稿                                                                     |
| 只改显示名或翻译                                         | 用 API 名定位，更新显示名                                                      | 已核实仅展示变化时保留草稿和操作。历史证据保留当时的标题和 API 名                                    |
| 删掉无关列                                               | 新查询移除该列；无权读取时立即停止展示和分享相关值                             | 不阻塞独立日期动作。若 AI 用过该列，旧建议须作废或重新生成                                           |
| 日期改为文本、单位变了、关系从单选变多选、候选值不再合法 | 提示字段规则变化，不做隐式转换                                                 | 冻结受影响动作，废弃对应预览和批准；在仍有读权时保留输入供比较，重新核对后再提交                     |
| 实体不可见、切换账号或撤销权限                           | 隔离旧范围，不用全局目录兜底                                                   | 停止读取、交接、发给模型和未派发的写入。允许释放工作区；已派发或结果未知的操作保留独立审计与恢复路径 |
| 只有部分元数据、查询超时                                 | 显示「暂时无法核实」，不能根据缺页推断删除                                     | 不扩大可见范围；无法核实的动作不提交。恢复后重查，不重发写请求                                       |

**边界条件：** 显示名相同不代表相同字段。若只知道同一 API 名，无法判断是改名还是删除后复用了同一个槽位，就不能承诺识别所有语义变化。涉及写入时需要稳定标识、上游代次或显式重新确认映射。纯业务含义变化若没有任何机器可见信号，需要管理员或插件维护者更新策略。

## 2. 审查发现（按影响排序）

P1 是开放动态资源前必须解决的问题；P2 是已有生命周期或维护成本问题。下面的反例来自合成插件，不表示已在真实站点发生错写或数据外发。当前仓内业务插件均未声明 `builder.resource`。

### P1：记录的值没变，写入的含义仍可能变

[SDK](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/plugin-sdk/runtime.d.ts#L98) 的 `connectionRevision` 表示连接代次，`version: 1` 是声明协议版本。[Origin](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-catalog.ts#L25) 保存来源、记录哈希和激活对象，没有查询当时的字段定义版本。[工作区](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-workspace.ts#L96) 复核标题和依赖值，[提交](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-execution.ts#L278) 复核参数、目标、差异和预演证据。只有适配器主动检查或上游拒绝时，这些检查才可能感知字段规则变化。

- 已批准后，把远端日期值改成数字：`conflict`，零派发。换成仍接受原日期字符串的另一套规则，预演仍只比较值：`applied`，一次模拟派发。
- 只给模拟 Operation 的 `preimageHash` 加规则版本，批准后变化会被挡住；若在查询之后、第一次预览之前变化，仍进入 `needs_approval`。此时首次预演已经使用新规则，缺少旧规则作为对照。

**修正：** 查询时固定证据，预览、确认及最终派发前比较相关规则。利用现有 `resourceIntent`、Approval 和 ChangeSet 绑定该证据，不要让客户端传入一个声称可信的版本。不能用连接代次兼任字段版本，也不能只依赖记录原值或全表哈希。

### P1：通用查询不能直接套一个固定实体绑定

[目录](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-catalog.ts#L102) 以列表 `operationId` 为键；两个资源复用同一个列表操作会因 `Duplicate resource key or query` 被拒绝。[签发行引用](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-catalog.ts#L346) 用声明中的 `entityType` 拼 URI，[详情](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-catalog.ts#L296) 核对 ID 和来源。V1 依赖插件按约定先收窄类型，并不解析任意结果的 `type`。

刻意让错误适配器返回 `Other/7`，详情返回 `Item/7`，二者标题、日期和 ID 相同，预览指向了 `items:june:Item/7`。实验停在预览，零写入。这是**不满足 V1 单一资源约定的适配器**，说明直接把一个多实体 `find` 挂到固定资源上不安全。

**修正：** 一个通用查询只登记一次，由服务端根据校验后的查询和真实连接解析本次唯一资源。核对列表行、详情和预览的系统、实体 API 名、ID 和授权范围。混合结果或证据不足时不签发可操作引用；不能让模型或前端指定可信目标。

### P1：新增字段默认不展示，仍可能进入普通工具回执

[字段投影](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-contract.ts#L221) 只取已声明的合法值；[普通工具](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/bridge/plugin-tools.ts#L337) 先写快照，并把快照预览放入模型回执。给合成列表新增一列，资源页没有该列，原始快照和工具返回的 `content` 里却都有它。没有发起模型请求。[原始快照 RPC](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/rpc/routes/foundation.ts#L63) 做会话检查，不执行资源字段授权。

**修正：** 动态适配器应在请求上游时限制字段，在返回 Operation 结果前再次过滤。普通模型工具、宿主页面、AI 提案分别有白名单。仅允许人看的数据不能经过默认工具回执；先用宿主专用只读入口。新权限检查还要覆盖旧引用读取和交接。不能承诺撤回早已进入历史或模型上下文的内容。

### P2：旧连接不可用时，用户也无法丢弃工作区

[discard](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resources.ts#L81) 先执行 `get → work.check()`，需要原连接仍可用。[清理逻辑](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-execution.ts#L156) 主要看关闭、注册有效性和期限。模拟连接代次递增后，读取和丢弃都失败，原请求仍为 `needs_approval`，同一目标的新请求受阻。推进测试时钟 301 秒后，原请求变为 `conflict`，新请求才可进入审批。

**修正：** 拆分「验证谁拥有这个工作区」和「是否还能访问上游」。前者足够执行丢弃，不允许因此读出内容。确定撤权或断开时主动撤销未派发的相关提案、预览和批准；不要释放 `in_flight` 或 `unknown` 的互斥保护。短暂网络错误不能视作撤权。

### P2：刷新插件会销毁工作状态，无法用作刷新字段的机制

[插件重载](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/plugin-loader.ts#L343) 先停用旧代次，再激活新声明。模拟更新使用无效标题字段，旧版本恢复后目录仍有一项，原工作区却已经不可用。这个行为能隔离旧插件，应该保留；普通字段刷新应独立于插件重载，校验完整候选后再替换目录版本。

### P2：单条校验重复遍历整页，部分失败也会扩大

[工作区检查](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-workspace.ts#L73) 遍历所有行准备详情；[请求提案](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-workspace.ts#L209) 又对每条记录异步复核，完成后每次都检查整页。通过真实 RPC，页大小与选择数均为 1、5、20 时，`get.prepareInput` 分别执行 **5、45、480** 次；20 条还调用了 500 次 `source`。实际详情读取为 1、5、20 次，不能把本地回调数当作网络请求数。

[采纳](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-workspace.ts#L329) 能逐条拒绝原值漂移；两条建议中若一条详情消失，当前 `Promise.all` 会整体失败，另一条也没采纳。建议把公共激活和来源检查与单行验证分开，保留所有异步返回后的版本复核。能证明仅该行失效时逐项报告；无法区分权限撤销与记录消失时，仍应整体拒绝。不要在同步 `source()` 或逐行循环里联网读取 Schema。

## 3. 拆包、单一职责与依赖倒置

**先做模块边界，再决定包边界。** 现有 `@coco/plugin-sdk/runtime` 是插件的类型入口，`@coco/runtime/rpc` 是桌面端类型入口。暂时没有第二个运行环境需要执行草稿算法。直接搬走五个领域文件会把数据库、审批和 Runtime 一起拖进新包。

| 现在的职责                                                                                                                                                                                                               | 建议边界                                                                                                                                                                                                            | 应禁止的依赖或行为                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [resource-contract.ts](../../packages/runtime/src/domain/resource-contract.ts) 同时校验插件回调、声明、字段与投影                                                                                                        | 纯字段值和兼容性规则独立；含 `Principal`、写 Operation 和回调的声明校验留在 Runtime                                                                                                                                 | 纯规则不读取账号、数据库或插件注册表。SDK 类型与运行时校验用同一组正反例对齐                           |
| [ResourceCatalog](../../packages/runtime/src/domain/resource-catalog.ts) 同时注册能力、执行查询、索引来源、签发页和行、准备详情                                                                                          | 静态注册表只负责归属、风险、冲突与激活生命周期；查询服务拥有来源、页、解析后的描述和回收                                                                                                                            | 不用重载插件刷新元数据；不向路由暴露可变 `pinned` 集合                                                 |
| [ResourceWorkspace](../../packages/runtime/src/domain/resource-workspace.ts) 同时持有草稿、历史、提案、远端校验                                                                                                          | 保留一个草稿状态所有者，提取纯比较、历史与重基规则。读取详情和来源检查由用例层负责                                                                                                                                  | 草稿规则不依赖 `ResourceCatalog`、`Page.origin.resource` 或网络；执行层不直接改 `work.dispatched`      |
| [ResourceExecution](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-execution.ts#L251) 同时管理预览、查询 Drizzle 表、处理审批、回查和结果协调 | 把按目标查占用及登记提交放到现有 [UI Action 状态存储](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/ui-action-state.ts)，通过窄接口交给资源用例  | 用例不直接导入 `drizzle-orm` 和 `storage/schema`；查询占用与预留之间不能增加 `await`，不跨网络持有事务 |
| [资源路由](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/rpc/routes/resources.ts#L64) 直接调用 `work.catalog.detail(work.page, row)`                         | 让已有 [资源服务](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resources.ts) 提供完成授权和复核的 `detail` 等用例。路由只处理输入、身份与返回值 | RPC 不再穿透工作区去拼内部对象。桥接只拿查询能力，插件加载器只拿注册能力                               |

建议依赖方向：装配与 RPC → 资源用例 → 字段和草稿规则。数据库、插件及远端元数据适配器实现用例实际用到的接口，由 [runtime.ts](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/runtime.ts#L211) 注入。优先用普通函数或 TypeScript 结构类型，不为每个类再建一个接口。保留已有私有写入口、单记录动作、审批、回执和未知结果恢复；不再建一套执行引擎。

**何时值得独立成包？** 例如桌面和 Runtime 确实都要执行同一份纯字段规范化、比较或输入校验时，才考虑 `@coco/resource-protocol`。候选内容只包括可序列化描述、字段值和纯规则。保持现有 SDK 导出路径兼容；不能从新包反向引用 Runtime，也不要让 Renderer 导入 Runtime 实现。拆包时需同步 workspace、构建顺序、声明产物、[边界扫描名单](../../scripts/check-boundaries.mjs#L280) 和打包验证。当前不新增包、依赖或 CI 规则。

## 4. 动态 Schema 的最小方案

### 插件作者怎么接

便签这类固定结构继续用 `builder.resource?.(...)`，不需要元数据服务。可变结构的插件只登记一次提供方（Resource Provider，负责发现和解释资源的服务端适配器）。下面是**接口草图**，不是 v0.7.0 可调用的 SDK：

```ts
builder.resourceProvider?.({
  key: "catalog",
  listOperationId: SCOPED_LIST,
  discover: discoverVisibleTypes,
  describe: describeAllowedFields,
});
```

- `discover` 分页返回当前范围可发现的类型标识和显示名。`describe` 按需解析选中的实体与字段。两者只通过已授权的只读能力获取数据，返回纯数据，不得动态注册工具、回调、风险等级或写操作。
- `SCOPED_LIST` 是保留了授权范围和实际实体类型的只读操作。宿主根据已校验参数和真实主体解析范围，校验结果行，再绑定描述快照。既有普通工具不能因为同名参数或匹配列名取得绑定。
- 首片只读。后续写操作仍由插件静态声明，声明允许的实体、输入、依赖、校验和 AI 字段。动态规则只能缩小权限。未知字段、未知类型和新实体都不能自动获得 `update`。
- 旧宿主跳过可选声明，原有静态插件和普通查询继续工作。新增 API 时按兼容性增量评估 SDK 和 RPC 版本；若改动旧工具输出或收紧既有公开接口，须单独评审迁移。

### 宿主怎么用

```ts
// 以下为拟议调用。范围和类型引用由宿主签发，只用于当前会话和主体。
const types = await resources.discover({ sessionId, providerRef, scopeRef });
const schema = await resources.describe({ sessionId, typeRef: selectedType.ref });
const result = await resources.query({
  sessionId,
  schemaRef: schema.ref,
  fields: checkedKeys,
});
const page = await resources.readPage({ sessionId, dataRef: result.dataRef });
```

`providerRef` 来自宿主已登记的提供方，`scopeRef` 来自用户已获准的范围选择，`selectedType` 是用户从 `types` 选中的一项。动态描述不能直接放进当前无项目参数的 `resources.list()`。若选择的列不再可用，在仍允许发现该字段时返回失效键，否则仅提示重新选择，不能静默查询所有列或切换项目。这里按 RFC 0008 的首选方案示意，给 `query` 增加与旧参数互斥的分支；需先验证旧客户端兼容性。

### 怎样判断旧操作还能不能用

1. **范围分开。** 缓存至少区分插件与激活代次、稳定连接及其代次、实际授权主体、业务范围、实体 API 名。展示标签另考虑语言。查询、工作区和用户选择仍限原会话。查询者与操作者不同时，用操作者权限重新解析，不沿用 Agent 的访问权。
2. **区分目录与投影。** 全量字段目录可以分页、搜索和延迟加载，当前结果只解析所需字段及必要身份、标题和依赖。不要把整个业务 Schema 塞进最多 64 个字段的 V1 声明。字段详情不足或枚举不完整时，不猜类型、不截断为完整选项、不开放写入。
3. **查询固定基线。** 在读取前解析字段规则并固定范围，异步返回后复核代次、类型和范围，再将不可变描述与来源绑定。保留旧快照，不用新规则重解释它。活动视图按当前权限重新投影，权限收回时也应限制旧引用，不能把历史当成继续访问的凭证。
4. **只比较真正用到的规则。** 动作检查身份、标题、`inputs ∪ dependsOn`、动作映射和权限；AI 还要覆盖实际分享的上下文字段。比较稳定标识、类型、单位、可空性、基数、关系目标、枚举 API 值、操作方式及必要策略版本。集合先排序；不把无关字段、布局和纯翻译算进去。元数据只能描述候选能力，实际授权和业务流转规则必须在操作时复核。
5. **刷新与提交分离。** 浏览可用有界的短时缓存、手动刷新和同范围请求合并。完成分页并校验后才替换目录；旧请求晚到不得覆盖新版本。确认、批准续提、派发前不能仅凭缓存期限放行。为选中字段批量复核规则，保留最终同步代次检查；远端支持条件写时传入版本。没有上游代次或事务时，最后一次复核与写入之间仍有竞争窗口。
6. **处置变更。** 用户草稿遇到相关规则变化进入待核对状态；原提案和批准不能复用。若字段本身已不可读，只显示受限原因。已经派发的请求继续沿用原动作 ID，失效通知不能抹去执行证据，结果未知时禁止自动重试。

## 5. ShotGrid 接入前必须解决的具体差异

- [现有插件](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/plugin-shotgrid/src/server.ts#L20) 注册了操作，没有注册资源。[entities / explain](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/plugin-shotgrid/src/server/queries.ts#L162) 支持项目和分页；它们可以提供元数据，不等于监听了后台变更。官方 API 明确：省略项目时，实体清单忽略项目级可见性，字段会被报告为可见。不能用一次站点级查询回答所有项目。[实体与字段可见性](https://developers.shotgridsoftware.com/python-api/reference.html#shotgun_api3.shotgun.Shotgun.schema_entity_read) · [字段详情](https://developers.shotgridsoftware.com/python-api/reference.html#shotgun_api3.shotgun.Shotgun.schema_field_read)
- 自定义实体即使改显示名，API 仍用 `CustomEntity01` 等原始类型名。相同显示名也可能指向不同类型。参见 [CustomEntities](https://developers.shotgridsoftware.com/python-api/cookbook/usage_tips.html#customentities)。
- 本地 CLI 0.3.2 的 `commands/schema.js:58–129` 中，实体字段列表只给 `name/label/type/editable/required`；单字段详情还有 `visible/readable/cardinality/constraints/operations`。有些值可以为 `null`，候选操作来自推导，不能当作用户实际写权。优先解析目标字段，避免枚举整个站点每个字段的详情。
- [scopedQuery](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/plugin-shotgrid/src/server/queries.ts#L54) 将项目约束加入最外层过滤，规范化结果不再单独保留 `projectId`；[get](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/plugin-shotgrid/src/server/queries.ts#L492) 只按类型和数字 ID 读取。应在资源专用适配器中保留经核实的项目范围，并验证记录归属。不要从任意过滤表达式反推授权。无项目归属的实体必须另有明确的范围策略。
- [记录 ID](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/plugin-shotgrid/src/contract.ts#L64) 为数字，V1 需要规范字符串；[现有更新预览](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/plugin-shotgrid/src/server/mutations.ts#L158) 使用 `字段 (操作)`，还可能带登录档案说明，[资源差异检查](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/src/domain/resource-execution.ts#L47) 要求精确字段键。不能直接把普通 `update` 注册成私有动作，也不能删掉核对信息来迎合格式。共享底层适配逻辑，分别保留机器可比的字段差异与人可核对的目标说明。记录身份与项目授权分开，以免同一目标换一种访问范围就绕过未知结果保护。

## 6. 证据、局限与推荐顺序

**静态检查。** `pnpm check:boundaries` 通过。另用 TypeScript 5.9.3 的 AST 和模块解析器扫描 `packages/runtime/tsconfig.json` 的 95 个生产源文件，含类型引用、重导出、静态可解析的动态导入。6 个资源文件均不在文件环内，静态模块解析失败 0 项；`plugin-discovery` 有 2 处运行期动态路径。现有门禁未禁止领域文件内的 ORM 查询，检查通过不代表依赖倒置已完成。未新增分层规则。

**工程回归。** 从仓库根目录在已安装依赖及已有插件构建产物的环境运行（Bash、Node 24.22.3）。Runtime、边界与存储共 58 项、插件 13 项通过。没有进行全仓回归或真实站点联调。

```sh
pnpm build:runtime
pnpm check:boundaries
pnpm exec vitest run packages/runtime/tests/{resource-workspace,plugin-host,plugin-tools,shotgrid-integration,openui-foundation,domain-storage}.test.ts scripts/check-boundaries.test.ts
node --test packages/plugin-shotgrid/tests/{server,integration}.test.mjs
```

**仓外验证。** 从 [资源测试夹具](https://github.com/ShawnDen-coder/Coco/blob/9d7636c078cd923e162419aaaf8ee53e807738b7/packages/runtime/tests/resource-workspace.test.ts#L48) 提取模拟插件，加上计数器及可独立返回列表和详情的替身；运行构建后的 Runtime、进程内 oRPC 路由和临时 SQLite。单独给模拟适配器增加查询时的规则基线，在第一次预览前、批准后、最后预演期间分别注入 13 种变化。39 种组合中，新增无关字段、改无关类型、改纯显示名、改无关枚举共 12 种各派发一次；相关类型变化、删除、重建、丧失写权、项目不符、元数据不完整、缺读取证据、实体不符和可观察代次变化共 27 种均零派发。这里的字段代次由替身提供，未证明真实服务提供同等证据。

另用真实 `parseResource/project` 和模拟目录将 202 个字段投影为 2 列，验证旧页不变、新实体只读、七个缓存键维度隔离、权限未知、错类型、错项目、迟到和不完整结果。未实现动态注册、完整授权、缓存服务、模型或界面。以上实验只证明规则和现有执行链可以配合。

**实施结果：** 本文保留 v0.7.0 的观察与早期接口草图。实际接口、上下文预算与 ShotGrid 离线验证见 [RFC 0008：动态资源与模型上下文](../rfc/0008-resource-evolution.md)。
