# RFC 0002：Coco 垂直插件包契约与静态检查规范

- **日期**：2026-12-29
- **状态**：历史草案。原有 `server.js`、`web.js` 入口在桌面端分别由运行时和界面加载，见[架构与边界](../architecture.md)。
- **基线提交**：`3b645ae`（`feat/openui-foundation`）
- **关联文档**：
  - [RFC 0001：P0 健壮性底座契约](./0001-domain-ade-p0-foundation.md)
  - Pi Roam `apps/roam/docs/writing-plugins.md`、`packages/chord/README.md`、`packages/durable/README.md`（架构思路参考）

---

## 一、目标与核心决策

保持 Coco 现有的精简底座（oRPC + Drizzle + `@openuidev/react-lang` + `@earendil-works/pi-coding-agent`）**不迁移到 Chord / Pi Durable**，借鉴 Pi Roam 中最贴合 Coco 场景的四条核心设计：

1. **双层职责彻底分离**：
   - **垂直代码插件包（本 RFC 定义）**：承载真实连接器、`Operation`（含 `preview`/`execute`/`verify`）、Sidebar 视图、OpenUI 自定义组件、ToolCard 渲染器和 Skills；
   - **用户级声明式配置（现有 `extensions.ts`）**：承载词表、实体关系规则、巡检定义与仪表盘参数。
2. **“工厂只声明，宿主统一激活”**：插件入口绝不直接操作全局单例注册表，而是把贡献交给宿主 `DeclarationBuilder`；宿主负责校验冲突、执行 `runsOf` 外联/命令策略、原子激活（失败回滚）以及按 `ownerId` 彻底卸载回收。
3. **契约是唯一公开 API**：插件目录必须有纯静态 `plugin.json`（不执行代码即可检查元数据）和独立 `contract` 入口；前端/服务端分别通过 `web`、`server` facet 接入。
4. **配置三分法与零明文密钥**：个人偏好/业务数据/OAuth 进数据库；可进 Git 的团队配置放 `<plugin>.json`；密钥只允许写引用（`"$ENV_NAME"` 或 `"!command"`），绝不写入配置文件或仓库。

### 明确暂缓（不照搬）

- 不引入运行时 esbuild 在线热替换插件代码（先走静态构建/启动期激活 + `deactivate` 回收）。
- 不做源码直发布跨版本 npm 剥类型加载器，也不引入 Chord 跨进程对象与 Cloud 隧道。
- 不在本 RFC 阶段切换 `@earendil-works/pi-coding-agent` 到 `@earendil-works/pi-durable`。

---

## 二、标准插件包结构

```text
coco-plugin-example/
  package.json        # "type": "module", peerDependencies 声明宿主包，version 与 plugin.json 一致
  plugin.json         # 纯静态清单：name / version / title / description / discovery / capabilities / permissions
  contract.ts         # 唯一公开契约：类型、Zod Schema、entityUri 命名、RPC/Action 契约
  server.ts           # ServerPluginFacet：声明 Operation / Connector / UiAction / runsOf / onDispose
  web.tsx             # WebPluginFacet：声明 Sidebar 视图 / BlockRenderer / ToolCard / OpenUI 扩展
  skills/             # 可选：随插件分发的 Skill 文档
  test/
    server.test.ts    # 服务端契约测试（使用内存 DomainDb）
    web.test.tsx      # 前端组件与真实页面测试
```

### 命名与工具派生规则

- 插件名必须为**点分 kebab-case**，以字母开头，例如 `acme.tasks`、`studio.pipeline-sync`；
- 保留前缀：`coco.*`、`builtin`、`builtin.*`，外部插件禁止使用；
- Agent 可见工具名由 `(pluginName, resource, verb)` 确定性派生：
  `acme.reading-list` + `item` + `update` → `acme__reading_list__item__update`（`.` 转 `__`，`-` 转 `_`）。
- 暴露给 Agent 的工具集应默认归属于可按工作区关闭的 toolset。

---

## 三、`plugin.json` 清单与静态检查

示例：

```json
{
  "name": "acme.tasks",
  "version": "0.1.0",
  "title": "Tasks",
  "description": "Manage tasks via governed operations and OpenUI views.",
  "capabilities": {
    "contract": "./contract.ts",
    "server": "./server.ts",
    "web": "./web.tsx",
    "skills": "./skills"
  },
  "permissions": {
    "outboundUrls": ["https://api.example.com/"],
    "commands": ["example-cli"],
    "toolsets": ["tasks"]
  }
}
```

### `pnpm plugin:check <dir>` 静态校验项（绝不执行插件代码）

1. `plugin.json` 满足 `.strict()` schema（禁止夹带 `script`/`eval` 等未知字段）；
2. 插件名符合点分 kebab-case 且未占用保留前缀（内置可通过 `--allow-reserved` 放行）；
3. `package.json` 存在，`"type": "module"`，且 `package.json.version === plugin.json.version`；
4. 宿主包（`react`、`react-dom`、`@openuidev/react-lang`、`@earendil-works/pi-coding-agent`、`@coco/server`、`@coco/web`）严禁放在 `dependencies` 中（应放 `peerDependencies` 或 `devDependencies`），避免双份 React 或运行时冲突；
5. `exports` 不得暴露 `own*` / `internal*` 私有路径；
6. `capabilities` 声明的所有相对路径必须存在且不得逃逸插件目录（防止 `..` 路径穿越）。

---

## 四、配置、密钥引用与 `runsOf` 策略

| 类别                             | 存放位置                       | 示例                                                       |
| -------------------------------- | ------------------------------ | ---------------------------------------------------------- |
| 个人偏好、OAuth 登录态、业务数据 | 数据库 / 本地 keyring          | 视图排序、令牌、任务快照                                   |
| 团队共享的声明式连接配置         | `<plugin>.json`（可审计）      | 端点 URL、项目映射、超时参数                               |
| 密钥 / Token                     | 仅保存**引用**，运行时解析     | `"$EXAMPLE_API_TOKEN"` 或 `"!cat /run/secrets/token"`      |
| 外联 URL 与外部 CLI 命令         | `permissions` + facet `runsOf` | `{ kind: "url", url }` / `{ kind: "command", executable }` |

策略判定（`evaluateRunPolicy`）：

- `deny` 优先级高于 `allow`；
- 显式声明了 `allow` 列表但目标未命中时，默认拒绝（fail-closed）；
- 插件激活前先校验其 `runsOf` 声明是否被宿主策略允许，拒绝时整体不激活（不留下半注册状态）。

---

## 五、激活与回收生命周期

### 服务端（`apps/server/src/domain/plugin-loader.ts`）

- 可选的 [`discovery` 声明](0005-capability-discovery.md)描述适用场景、覆盖范围和限制。宿主只将它用于检索，不授予权限。
- 插件导出 `ServerPluginFacet`，`declare(builder)` 只收集声明：`operation`、`connector`、`uiAction`、`runsOf`、`onDispose`。
- `PluginHost.activate(manifest, facet)`：
  1. 校验 `manifest` 与 `facet.name === manifest.name`；
  2. 执行 `runsOf` 策略校验；
  3. 按顺序注册到 `OperationRegistry`、`ConnectorRegistry`、`UiActionRegistry`（统一打标 `ownerId = manifest.name`）；
  4. 任一步失败立即回滚已注册项并抛错。
- `PluginHost.deactivate(pluginName)`：调用 `unregisterByOwner(pluginName)` 回收全部能力，并执行 `onDispose` 回调。

### 前端（`apps/web/src/plugins/loader.ts`）

- 插件导出 `WebPluginFacet`，`declare(builder, host)` 只收集声明：`sidebarNavItem`、`sidebarSection`、`blockRenderer`、`toolCardRenderer`、`openuiComponent`、`openuiAction`、`appView`。
- `builder.appView({ id, title, description }, component)` 注册[应用入口](0004-open-view.md#插件怎么接入)。可选的 `description` 向模型说明用途；不提供时保留原有行为。入口由宿主绑定插件名称，不能声明内置菜单提示或覆盖其他插件。
- `toolCardRenderer(name, renderer, { responseLayout: "summary" })` 和 `openuiComponent(component, { responseLayout: "summary" })` 可将紧凑摘要交给宿主排版。宽容器可将单个摘要与正文并排，同一张 OpenUI 卡片中的多个摘要可组成网格；窄容器自动堆叠。表格、图表和复杂控件应省略该选项（默认 `"full"`）。模型不指定列宽。
- 组件可在渲染时调用 `host.useTurnPreviews?.(operationId)`。返回本回答内该插件同一操作的成功预览，最新在前。先校验业务标识和数据形状再展示；旧宿主可能没有此 Hook，截断或失败的回执不会返回。该接口不发起新请求，也不代表业务写入成功。
- `activateWebPlugin(facet)` 原子挂载全部 UI 贡献（统一打标 `ownerId = facet.name`）；若中途失败（如试图覆盖内置 OpenUI `Card`），立刻回滚已挂载项。
- `deactivateWebPlugin(pluginName)` 统一调用 `unregisterSidebarByOwner`、`unregisterBlockRenderersByOwner`、`unregisterToolCardsByOwner`、`unregisterOpenUIByOwner`，触发 React 订阅重绘并回收视图。

---

## 六、四层验收策略

1. **契约与静态检查**：`pnpm plugin:check <dir>` + `scripts/check-plugin.test.ts`；
2. **服务端单测**：内存 `DomainDb` 验证原子激活、策略拦截、失败回滚与完整回收（`apps/server/tests/plugin-host.test.ts`）；
3. **前端注册与组件测试**：验证跨注册表原子挂载、覆盖核心组件回滚与完整卸载（`apps/web/tests/web-plugin-loader.test.ts`）；
4. **端到端验证**：真实服务 + Headless Edge CDP 验证插件视图与 OpenUI 卡片（沿用 `verify` 流程）。

---

## 七、后续演进（不在本次落地范围）

- 基于目录锁与校验和的启动期自动发现（`plugins.lock.json`）；
- 把 `permissions` 与 `runsOf` 接入统一 CLI 适配连接器（`CliConnector`）；
- 在 `extensions.ts` 中补齐 `checks[].queryRef` / `workflows` / `dashboards` 的受控执行器。
