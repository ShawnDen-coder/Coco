<p align="center">
  <img src="apps/desktop/public/coco-icon.png" alt="Coco app logo" width="128" />
</p>

# Coco

Coco 是一个基于 [Pi](https://github.com/earendil-works/pi) 的基础 **ADE（Agentic Desktop Environment）底座**。

它以单个 Electron 桌面应用承载完整的本地 Agent 运行时、交互界面、插件宿主、审批门控与定时调度，不依赖独立 HTTP 服务。会话、工具、审批、审计、变更集与插件都在本机运行；模型请求与外部连接服务仍需联网。

## 核心能力

- **Pi 原生基础设施**：直接复用 `@earendil-works/pi-coding-agent`（`ModelRuntime`、`SessionManager`、`DefaultResourceLoader`、`createAgentSession` 等），不重复造 Agent 循环、模型注册表或会话存储。
- **三层隔离与 MessagePort 通信**：Electron Main 负责窗口、单实例锁、系统凭证与受控资源协议；Renderer 启用沙箱与上下文隔离，仅通过 `@coco/runtime/rpc` 类型导入经 oRPC MessagePort 调用本地运行时；嵌入式运行时独立运行在 Utility Process 中，不依赖 Electron 与 React。
- **插件化扩展底座**：通过 `@coco/plugin-sdk` 提供统一契约与双端入口（运行时 `server.js`、界面 `web.js`），支持从内置目录或授权本地目录安装可信插件；资源通过带校验和的协议加载。仓库中的插件和示例均用 TypeScript / TSX 开发，构建后以原生 JavaScript ESM 交付。桌面安装包内置 ShotGrid 和 Weather。
- **生成式 UI（OpenUI）**：`packages/openui-catalog` 与 Renderer 的 `genui/library.tsx` 保持同步；后端文本流与 JSONL 保持原始文本，前端经 `splitter.ts` + `BlockRegistry.tsx` 渲染，交互事件统一经 `apps/desktop/renderer/lib/actions.ts` 分发。
- **安全基线**：启动前剥离 `COCO_ACCESS_TOKEN` 与 LLM Provider API Key，通过 `modelRuntime.setRuntimeApiKey(...)` 注入，避免 `bash` 等子进程继承密钥；持久化密钥使用 Electron `safeStorage`；高危工具调用经 `packages/runtime/src/approval.ts` 拦截，并强制超时自动拒绝。
- **形式化验证**：`verification/` 提供 `EventStream`、`Approval`、`PersistentApproval`、`ChangeSet`、`SchedulerLease`、`PluginLifecycle` 的 TLA+ 与 Lean 4 模型，校验事件流、审批幂等、租约与插件生命周期等关键不变量。

## 仓库结构

```text
apps/
  desktop/               Electron 主进程、受限 preload、沙箱 React Renderer 与 Utility Process 适配器
packages/
  runtime/               嵌入式 Pi 运行时（会话、SQLite、调度、审批、审计、ChangeSet、插件与 oRPC 路由）
  openui-catalog/        OpenUI 组件定义、签名与示例（与 Renderer library 保持同步）
  plugin-sdk/            插件契约与类型（runtime / renderer / node 入口）
  plugin-shotgrid/       内置 ShotGrid CLI 插件
  plugin-weather/        内置 Weather 插件（Open-Meteo）
  plugin-planner/        日程看板插件（演示数据）
examples/
  plugin-hello-ts/       TypeScript 插件模板
  plugin-hello/          便签与侧边栏示例
  plugin-mcp-hooks-demo/ MCP 与命令钩子示例
verification/            TLA+（tla/）与 Lean 4（lean/）形式化规范
docs/                    中英文架构、部署、验证与 RFC 文档
```

边界约束由 `pnpm check:boundaries` 强制检查：Renderer 只能从 `@coco/runtime/rpc` 导入类型，禁止直接引入 Node、Electron、Pi、运行时实现或跨包私有模块；共享包不得反向依赖 `apps/`。

## 快速开始

### 从源码开发

环境要求：**Node.js 24**、**pnpm 10.30.3**。在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

开发模式下 Vite 仅在本机回环地址提供 Renderer 资源，不暴露后端 HTTP API。不要将开发构建指向你唯一一份正式数据目录。

`pnpm dev` 的终端逐行显示诊断事件。按 `runtimeRunId` 串起一次启动、初始化、就绪和退出；`stage` 表示阶段，`elapsedMs` 是距本次启动的毫秒数。重启后可在 Electron 用户数据目录的 `logs/runtime.jsonl` 查看记录（不是 `DATA_DIR`）。单文件上限 1 MiB，保留上一份 `.1`；连接界面和插件清点等开发细节仅显示在终端。两种模式均不输出原始异常、凭证、对话内容或子进程 stderr。

### 运行打包版

在 Windows 上运行安装程序，或从完整解包目录启动 `Coco.exe`，在 **设置 → 模型** 中填写 API Key（如 DeepSeek）即可使用。无需单独安装 Node.js、pnpm 或启动本地服务。

新安装的数据默认存放在 `~/.coco/`，已有安装继续使用原数据目录。关闭最后一个窗口会停止运行时与调度器。升级或导入旧数据前请阅读[安装与数据迁移](docs/deployment.md)。

## 常用命令

| 命令                                          | 用途                                                 |
| --------------------------------------------- | ---------------------------------------------------- |
| `pnpm dev`                                    | 构建运行时并启动桌面开发模式                         |
| `pnpm build && pnpm start`                    | 编译并启动生产版桌面应用                             |
| `pnpm package` / `pnpm dist`                  | 构建当前平台的解包目录 / 安装包（输出至 `release/`） |
| `pnpm check`                                  | 运行 Biome 格式与静态检查                            |
| `pnpm check:boundaries`                       | 检查模块依赖与架构边界                               |
| `pnpm typecheck`                              | 全仓库 TypeScript 类型检查                           |
| `pnpm test`                                   | 运行 Vitest 单元测试                                 |
| `pnpm plugin:check:all && pnpm plugin:test`   | 校验插件契约并运行插件测试                           |
| `pnpm smoke`                                  | 使用临时配置启动真实 Electron 窗口执行冒烟测试       |
| `pnpm test:e2e release/win-unpacked/Coco.exe` | 测试 Windows 解包版（含设置面板与 CLI shim）         |
| `pnpm eval:genui`                             | 运行 GenUI 评测脚本                                  |
| `pnpm formal`                                 | 运行全套 TLA+ / Lean 4 形式化验证                    |
| `pnpm docs:build`                             | 构建并校验中英文文档站点                             |

提交或发起 PR 前请确认通过：`pnpm check`、`pnpm check:boundaries`、`pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm smoke`。

## 文档

[中文文档站](https://shawnden-coder.github.io/Coco/) · [English documentation](https://shawnden-coder.github.io/Coco/en/)。以下链接对应当前检出版本。

- **中文**：[使用指南](docs/workflows.md) · [插件开发](docs/plugins.md) · [资源接入](docs/resources.md) · [系统架构](docs/architecture.md) · [测试与形式化验证](docs/verification.md)
- **English**：[User guide](docs/en/workflows.md) · [Plugins](docs/en/plugins.md) · [Resources](docs/en/resources.md) · [Architecture](docs/en/architecture.md) · [Verification](docs/en/verification.md)
- **工程约定**：[AGENTS.md](AGENTS.md)（架构边界、安全基线、UI 与 GenUI 规范）
