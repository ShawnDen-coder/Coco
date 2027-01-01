# 本地开发与打包

只想使用 Coco？请[下载安装包](/deployment)。以下命令面向维护者，均从仓库根目录运行。

## 启动开发版

按 `.node-version` 使用 Node.js 24 和 pnpm 10.30.3。先在当前终端把 `DATA_DIR` 设为一个专用目录，避免加载日常会话、插件状态与定时任务。例如在 PowerShell 中运行 `$env:DATA_DIR = Join-Path $HOME "Coco-Dev"`。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 编译运行时和插件，随后启动 Electron 与界面开发服务器。不要把开发服务器当作业务 API。首次启动后仍需[选择模型](/providers)。若只验证插件契约，可以跳过启动应用，直接跑[示例测试](/plugins)。

## 先找改动位置

| 你要改什么               | 从哪里开始                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| 窗口、端口、凭据         | `apps/desktop/main/`、`preload/`、`runtime/`。让主进程保管密钥，适配器只负责端口。                    |
| 聊天结果、按钮、插件页面 | `apps/desktop/renderer/` 的 `renderers/`、`lib/actions.ts` 和 `plugins/`。                            |
| 模型请求和资源逻辑       | `packages/runtime/src/bridge/`、`domain/`、`rpc/`。先分清用例、纯规则和存储。                         |
| 共享契约                 | `packages/plugin-sdk`、`packages/app-protocol`、`packages/openui-catalog`。修改后检查插件与宿主两端。 |

新增 OpenUI 组件时，同步组件目录与 `apps/desktop/renderer/genui/library.tsx`。参数严格按位置传递，省略中间参数用 `null`。不要修改保存的原始消息来适配界面。

## 数据库迁移

在 `packages/runtime/src/domain/storage/schema/` 按领域维护表，新增模块从 `index.ts` 导出。使用 Drizzle 的 `$inferSelect` 和 `$inferInsert` 推导存储类型。关闭使用同一目录的应用，确认 `DATA_DIR` 是专用测试目录，再运行：

```sh
pnpm db:generate --name=describe_change
pnpm db:check
pnpm db:migrate
```

审查并一并提交 `packages/runtime/drizzle/` 新增的 SQL 和快照，不改写已发布迁移。`db:check` 检查迁移历史和未生成的结构变更。`db:migrate` 与桌面启动共用 Drizzle 迁移入口，未设置 `DATA_DIR` 时只操作 `packages/runtime/.data/`。不要对用户库运行 `push`。

旧库升级前先备份。Coco 会一次性转换旧迁移记录，保留已完成的版本，再由 Drizzle 执行后续迁移。升级失败时请保留备份和错误信息，不要手工删除迁移记录。

## 插件热重载

`pnpm dev` 已经监听插件源码。只开发插件时才单独运行 `pnpm plugin:watch`，不要同时启动两个监听进程。

1. 在「设置 → 扩展」启用插件。首次启用目录中的可用插件时会自动安装。开发版为已经安装且启用的同名插件加载可信工作区 `packages/plugin-*/` 下的开发副本。
2. 修改 `src/` 里的 TS、TSX、共享契约或清单并保存。编译和静态检查通过后替换 `dist/`。仅改界面不会重新初始化后端。旧 JavaScript 插件直接监听原目录。
3. 如果仍是旧效果，检查终端。编译或静态检查失败会保留上次可用产物。新增插件目录要重启开发进程；修改技能后要重新安装插件并重启。

热重载不改写已安装副本和锁文件，但持久化状态仍使用当前数据目录。仅有 MCP 和钩子的示例将 `src/hook-guard.mts` 编译为 `dist/hook-guard.mjs`，并复制 `hooks.json`、`mcp.json` 和技能。配置要引用编译后的文件名。

## 构建和检查安装包

| 命令                                 | 产物或检查                           |
| ------------------------------------ | ------------------------------------ |
| `pnpm build && pnpm start`           | 运行编译后的桌面程序。               |
| `pnpm build && pnpm test:plugin-dev` | 在临时目录验证插件热重载。           |
| `pnpm package`                       | 在 `release/` 生成当前平台的解包版。 |
| `pnpm dist`                          | 构建当前平台安装包。                 |

构建成功不代表完成签名、公证或系统安装验收。发布环境需要有效的 `CSC_LINK` 或 `WIN_CSC_LINK` 及相应凭据；Apple 公证另需配置。完整检查见[测试与形式化验证](/verification)。

## 本地预览文档

```sh
pnpm docs:dev
```

打开终端输出的本地地址，保留 `/Coco/` 前缀。页面对放在 `docs/` 和 `docs/en/`，导航来自 `docs/pages.mjs`。运行 `pnpm docs:check` 检查双语结构，再用 `pnpm docs:build` 生成并检查静态站。`pnpm docs:preview` 预览构建结果。

## 设计决策与研究资料

下列链接指向仓库，保留当时的设计理由。早期草案不替代所用版本的 SDK、路由和测试。尚未合并的设计请在当前检出目录的 `docs/rfc/` 中阅读。

- **基础与插件**：[0001 基础契约](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0001-domain-ade-p0-foundation.md)、[0002 插件包](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0002-plugin-package-contract.md)、[CLI 与展示协议](https://github.com/ShawnDen-coder/Coco/blob/master/docs/agent-cli-contract.md)。
- **模型与交互**：[0003 提供方](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0003-ai-providers.md)、[0004 应用链接](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0004-open-view.md)、[0005 能力发现](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0005-capability-discovery.md)。
- **从表格到资源**：[0006 讨论稿](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0006-table-actions.md)、[0007 资源工作区](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/0007-resource-workspace.md)、[RFC 目录](https://github.com/ShawnDen-coder/Coco/tree/master/docs/rfc)中的 `0008-resource-evolution.md`（动态字段和模型上下文）。
- **实验依据**：[研究目录](https://github.com/ShawnDen-coder/Coco/tree/master/docs/research)收录表格操作、应用视图交接和历史实验。`resource-schema-evolution.md` 记录的是 v0.7.0 基线，不是今天的验收预期。
