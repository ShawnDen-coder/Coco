# 从操作到应用视图

如果用户只需要问一句话得到答案，先实现一个只读操作（Operation）。如果用户还要反复筛选、填表或切换记录，再提供应用视图（App View）。两处调用同一个操作，服务端只维护一套输入规则。

## 运行 Typed Hello

准备好[源码开发环境](/development)，在仓库根目录运行以下命令。这个例子不需要模型密钥或业务账号。

```sh
pnpm plugin:build
pnpm plugin:check examples/plugin-hello-ts/dist
node --test examples/plugin-hello-ts/tests/plugin.test.mjs
```

最后一条命令直接加载编译后的两个入口。测试会拒绝只含空格的名字，把 `" Ada "` 规范成 `"Ada"` 并检查返回值 `Hello, Ada!`。它还用最小宿主替身检查视图注册，不会启动 Electron。

要在桌面端试用，请用独立数据目录启动开发版。在「设置 → 扩展」中从本地目录安装并启用 `examples/plugin-hello-ts/dist/`。在对话中请求打开 Typed Hello，点击应用链接，再点击 **Say hello**。该按钮传入的是 `Coco`，所以界面应显示 `Hello, Coco!`。

## 顺着按钮找到代码

从[示例源码](https://github.com/ShawnDen-coder/Coco/tree/master/examples/plugin-hello-ts/src)开始。打开 `web.tsx`，找到按钮的调用：

```ts
const result = await invokeOperation(greet, { name: "Coco" });
```

| 文件          | 这个例子做了什么                            | 改成自己的插件时检查什么                                                           |
| ------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `plugin.json` | 声明 `example.typed-hello` 与两个入口       | 清单、服务端和界面端的名称、版本一致，路径指向交付的 JS。                          |
| `contract.ts` | 定义 `greet`、`GreetingInput` 和 `Greeting` | 两端共用操作 ID 与类型，不放凭据或服务端逻辑。                                     |
| `server.ts`   | `builder.operation` 注册只读操作            | `parameterSchema` 描述参数；`inputSchema.safeParse` 在运行时拒绝非法输入。         |
| `web.tsx`     | `builder.appView` 注册 `hello` 视图         | 用 `TypedRendererPluginHost` 约束调用，使用宿主注入的 React 和 `invokeOperation`。 |

宿主把插件名与视图 ID 组成 `coco://ui/plugins/example.typed-hello/hello`。在 Coco 内点击时，宿主重新核对路由、归属和参数。链接只负责导航，不能授权操作。桌面端支持对话框、面板和工作区。指定 `presentation: "inline"` 可在用户点击后直接在原回答下展开视图。历史消息不会自动加载它。

## 选择扩展方式

| 你要解决的问题                 | 接入方式与示例                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 如何让模型找到插件？           | 在清单的 `extensions.com.coco.desktop.discovery` 声明摘要、适用问题和限制。参考 [Weather](https://github.com/ShawnDen-coder/Coco/tree/master/packages/plugin-weather/src)。           |
| 如何复用现有工具服务？         | 通过模型上下文协议（MCP）接入服务；技能提供使用说明，钩子处理生命周期事件。参考 [MCP 与钩子示例](https://github.com/ShawnDen-coder/Coco/tree/master/examples/plugin-mcp-hooks-demo)。 |
| 只需在回答中展示结果？         | 普通操作返回结构化数据和展示提示。中间表格默认在工具调用内，最终回答可用 OpenUI 的 `DataTable` 引用普通快照。                                                                         |
| 需要独立页面和连接设置？       | 用 App View 处理业务，用设置卡管理连接。参考 [ShotGrid](https://github.com/ShawnDen-coder/Coco/tree/master/packages/plugin-shotgrid/src)。                                            |
| 需要可信记录、草稿或动态字段？ | 按[资源接入指南](/resources)声明。不要用表格行号、应用链接或模型生成的 ID 确定写入目标。                                                                                              |

插件知道如何连接具体系统。宿主负责能力归属、调用策略和审批。分进程不能隔离恶意插件，只安装可信来源的代码。普通工具的预览可能进入模型请求，请在插件返回数据前去掉不必要的字段。敏感操作请先读[执行与恢复](/execution)。

表格按字段声明显示时长。原值用分钟，例如 `columnFormats: { effort: { type: "duration", minutesPerWorkday: 360 } }` 将 720 分钟显示为 2 人天。省略换算比例时显示分钟。列名不触发换算；旧快照的 `workMinutes` 仍按每天 480 分钟回放。范围选择器可用 `scopeName` 指定业务名称。

Runtime 默认不允许插件启动命令或访问外部地址。桌面发行配置预设 ShotGrid 命令和 Open-Meteo 地址。`COCO_PLUGIN_ALLOWED_COMMANDS` 和 `COCO_PLUGIN_ALLOWED_URLS` 分别替换相应列表，用逗号分隔，空字符串表示全部禁止。插件声明不能授予权限。

## 回答组件还是应用视图？

看用户下一步要做什么。同一个回答下方可以同时有结果和工作入口。比如，用户查询任务后，先用 `DataTable` 展示本次筛选的快照；只有用户选择浏览最新数据时，才打开项目表格。实时表格不会继承上一次查询的筛选条件。

- **展示结果**：优先使用宿主组件。需要天气趋势、日程等专业展示时，用 `builder.openuiComponent` 注册回答组件。通过 `host.useTurnPreviews` 或 `host.useTurnDataRef` 取同一回答中本插件的操作结果。缺少数据时给出加载入口，不要在挂载时自动查询或修改数据。
- **持续工作**：用 `builder.appView` 注册视图，例如预警管理、完整排期或建单。位置由 `presentation` 决定：`inline` 在原回答下方，其他选项是 `dialog`、`panel` 和 `workspace`。普通导航用应用链接；`OpenView(uri)` 只导航，不提交。
- **解析特殊格式或兼容旧消息**：用 `builder.blockRenderer`。宿主也通过这层解析 `openui`。不要为同一张卡片再设计一种模型输出语法。旧版天气和建单代码块现在只显示入口，用户点击后才加载。

桌面端等回答结束且代码块闭合后再挂载插件回答组件。设置中的组件库只展示插件示例源码。插件仍是可信代码，这些展示规则不能替代运行时授权。

### 传递工作上下文

普通链接不携带草稿或记录。需要上下文时，注册无路由参数的内联视图，第三个参数指定来源。这类视图不会出现在普通应用链接目录中。

```ts
builder.appView(
  { id: "create", title: "核对并创建", presentation: "inline" },
  Create,
  { requires: "draft" },
);
// 在本插件的回答组件中返回入口。用户点击后，Create 才收到 draft。
return host.renderViewLink?.("create", { title: "示例" });
```

上例传递的是候选值，最多 8 KiB。不要传凭据、令牌或确认状态。关闭视图会丢弃未提交的编辑，ChangeSet 会保留已登记的执行结果。每次打开视图时，先查 `submission.status(operationId)`：

- `null`、`not_attempted`（未派发）或 `rejected`（明确拒绝）：重新读取字段定义，校验输入并预览。用户确认后才调用 `submission.submit(operationId, input)` 申请审批。审批取消或超时不会派发，也不会覆盖上次执行记录。
- `pending` 或 `confirmed`：显示当前状态，不再提交。`unknown`：先只读核实，不能自动重试。

同一回答入口重载后仍能查到原操作的记录。不同回答中的入口不能互相防重。

核对已有记录时，注册 `{ requires: "selection" }`，在 `renderResources` 的选项中把 `selectionView` 设为该视图 ID。用户从当前页选择最多 20 条记录。宿主复核归属、权限、记录内容和草稿版本，一次性交接只读值，随即释放临时工作区。用 `renderSelection?.()` 沿用表格中的字段名称和格式。选择不授予写权限。

### 让模型选对组件

服务端声明组件签名和位置参数示例，桌面端注册同名组件。宿主按当前任务、插件归属和客户端已加载清单选择最多 8 个插件组件，说明合计不超过 4 KiB。用 `operations` 限定哪些操作的回执可以推荐组件；空数组表示不在工具回执中推荐。组件不可用时，保留文字或工具结果，不编造入口。

## 建立自己的插件目录

1. 复制 `examples/plugin-hello-ts/` 到 `packages/plugin-<name>/`，跳过 `dist/` 和 `node_modules/`。更改包名、清单、共享标识及测试中的预期值。
2. 将目录加入 `pnpm-workspace.yaml`，运行 `pnpm install`。为新操作写一个成功用例和一个非法输入用例。
3. 运行 `pnpm typecheck` 和 `pnpm plugin:test`。后者会重新编译插件。另用 `pnpm plugin:check` 加你的 `dist/` 路径检查新插件。
4. 只分发 `dist/`。保留原生 ESM、清单和资源。不要打包 React、TypeScript 编译器、密钥或本地数据。旧 JavaScript 插件可继续使用原目录。

修改源码后如何让界面更新，见[开发与热重载](/development)。
