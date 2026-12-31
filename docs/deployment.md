# 安装与数据迁移

GitHub Releases 提供 Windows（`.exe`）、macOS（`.dmg`）与 Linux（`.AppImage`）安装包及 `SHA256SUMS.txt` 校验清单，均内置 Electron 与本地运行时。使用解包版时，请保留可执行文件旁边的全部文件。首次运行后，在设置中配置模型提供方。ShotGrid 插件还需要可用的 ShotGrid CLI 和独立授权。

未配置代码签名与公证凭证的构建会触发系统提示：Windows SmartScreen 选择「仍要运行」；macOS 首次打开若被拦截，可在「隐私与安全性」中放行或执行 `xattr -cr /Applications/Coco.app`；Linux 使用 AppImage 前需赋予可执行权限（`chmod +x Coco-*.AppImage`）。

## 从旧版导入个人数据

仅在目标 `data` 目录尚不存在时导入。导入会加载备份中的插件并启动定时任务，请只选择可信的个人备份。

1. 退出旧版，确认没有运行中的任务。完整备份原数据目录，包括 `coco.sqlite`、`brain`、`workspaces` 和插件状态。不要删除原件。
2. 在 Windows PowerShell 中进入应用目录，运行 `.\Coco.exe --import-data`。在系统对话框中选择包含 `coco.sqlite` 的备份目录，例如旧版的 `.data` 副本。
3. Coco 在临时副本上检查数据库并执行必要的升级，确认通过后才启用该目录。它拒绝带运行锁、符号链接、团队归属或混合身份的数据，不会合并或覆盖现有目录。
4. 重新配置密钥并核对会话、插件与定时任务。导入不复制 `secrets/`，不迁移旧浏览器偏好，也不会重写历史消息中的绝对路径。保留备份以便回退。

新安装默认使用 `~/.coco/`（Windows 为 `%USERPROFILE%\.coco`）。已有安装继续使用 Electron 用户数据目录中的 `data/`，例如 Windows 的 `%APPDATA%\Coco\data`，避免破坏历史绝对路径和凭据。可用 `DATA_DIR` 显式指定独立目录。如果两个位置都有 Coco 数据，请明确选择，不会自动合并。不要让多个版本共享可写目录。

升级前请关闭 Coco 并备份整个数据目录。首次启动时，Coco 在持有目录锁的情况下将本应用旧的 `brain/.pi/` 移至同一数据目录下的 `agent/`。如果新旧 Agent 目录同时存在，启动将停止，不覆盖任一目录。请先核对备份再处理冲突。不会迁移独立 Pi CLI 的配置。若需回退，请恢复升级前的完整备份。

- `AGENTS.md` 是 Coco 的个人指令。旧版 `brain/AGENTS.md` 仍有效；工作目录及记忆保留在 `brain/`。
- `agent/sessions/` 存放会话，`agent/skills/` 存放个人技能。Coco 还会加载已启用插件的技能，但不自动载入用户主目录或父目录中的共享技能、指令、CLI 扩展和提示模板。通过「设置 → 扩展」管理插件及 MCP 服务。
- `secrets/` 与指令、会话分开，密钥仍由桌面端的系统安全存储保护。目录隔离不是文件系统沙箱。

## 从源码构建

开发环境需要 Node.js 24 和 pnpm 10.30.3。在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

### TypeScript 插件

从 `examples/plugin-hello-ts/` 复制模板到 `packages/plugin-<名称>/`，不要复制 `dist/` 和 `node_modules/`。更新包名、`src/plugin.json` 和 `src/contract.ts` 中的身份信息，在 `pnpm-workspace.yaml` 注册目录并运行 `pnpm install`。仓库内的所有插件和示例都使用这套构建流程。

- 在 `src/contract.ts` 共享操作名、参数和回执类型。在 `src/server.ts` 用 SDK 声明操作，仍需在运行时校验输入。在 `src/web.tsx` 使用宿主注入的 React 和 `TypedRendererPluginHost`，不要导入 React 运行库或后端模块。
- 仅提供 MCP 和钩子的插件可参考 `examples/plugin-mcp-hooks-demo/`。构建时会把 `src/hook-guard.mts` 编译为 `dist/hook-guard.mjs`，并复制 `mcp.json`、`hooks.json` 和 `skills/`。钩子配置应引用编译后的文件名。
- 运行 `pnpm typecheck` 检查类型，`pnpm plugin:build` 构建插件，`pnpm plugin:test` 重新构建并测试交付产物。测试放在 `tests/*.test.mjs`，从 `dist/` 加载真实入口，至少覆盖一次成功调用和一次非法输入。
- 手动安装或分发时只选插件的 `dist/`。该目录包含 ESM 入口、清单和资源，不依赖 TypeScript。已有 JavaScript 插件继续使用原目录。

### 插件热重载

`pnpm dev` 会自动编译 TypeScript 插件并监听 `src/`。编译或静态检查失败时保留上次可用的 `dist/`，修复后保存即可。只开发插件时可单独运行 `pnpm plugin:watch`，不要同时运行两个监听进程。

运行 `pnpm dev` 后，在「设置 → 扩展」中打开插件开关，首次开启会自动安装插件。启动时，Coco 会为已安装且启用的同名插件加载可信工作区 `packages/plugin-*/` 下的开发副本。修改 `src/` 下的界面、服务端、共享契约或清单后，Coco 会在构建成功时加载新产物，无需刷新窗口。旧版 JavaScript 插件仍直接监听原目录。修改界面不会重新初始化插件后端。后端加载失败时请查看开发终端；修正后再次保存即可。

热重载不会改写已安装副本或锁文件。插件持久化状态仍使用当前数据目录，建议设置独立的 `DATA_DIR`。新增插件目录后请重启开发进程。技能文件不参与热重载，修改后仍需重新安装插件并重启。运行 `pnpm build && pnpm test:plugin-dev` 可在临时目录验证热重载。

### 编译与打包

`pnpm build && pnpm start` 启动编译版。运行 `pnpm package` 生成解包目录，或运行 `pnpm dist` 生成当前平台的安装包。产物位于 `release/`。CI 发布流水线会在配置 `CSC_LINK` / `WIN_CSC_LINK` 与 Apple 公证凭证时自动启用签名与公证；本地未配置凭证的构建不代表已完成签名或系统安装验收。
