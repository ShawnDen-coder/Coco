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

## 建立自己的插件目录

1. 复制 `examples/plugin-hello-ts/` 到 `packages/plugin-<name>/`，跳过 `dist/` 和 `node_modules/`。更改包名、清单、共享标识及测试中的预期值。
2. 将目录加入 `pnpm-workspace.yaml`，运行 `pnpm install`。为新操作写一个成功用例和一个非法输入用例。
3. 运行 `pnpm typecheck` 和 `pnpm plugin:test`。后者会重新编译插件。另用 `pnpm plugin:check` 加你的 `dist/` 路径检查新插件。
4. 只分发 `dist/`。保留原生 ESM、清单和资源。不要打包 React、TypeScript 编译器、密钥或本地数据。旧 JavaScript 插件可继续使用原目录。

修改源码后如何让界面更新，见[开发与热重载](/development)。
