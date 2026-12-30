# 安装与数据迁移

GitHub Releases 提供 Windows（`.exe`）、macOS（`.dmg`）与 Linux（`.AppImage`）安装包及 `SHA256SUMS.txt` 校验清单，均内置 Electron 与本地运行时。使用解包版时，请保留可执行文件旁边的全部文件。首次运行后，在设置中配置模型提供方。ShotGrid 插件还需要可用的 ShotGrid CLI 和独立授权。

未配置代码签名与公证凭证的构建会触发系统提示：Windows SmartScreen 选择「仍要运行」；macOS 首次打开若被拦截，可在「隐私与安全性」中放行或执行 `xattr -cr /Applications/Coco.app`；Linux 使用 AppImage 前需赋予可执行权限（`chmod +x Coco-*.AppImage`）。

## 从旧版导入个人数据

仅在目标 `data` 目录尚不存在时导入。导入会加载备份中的插件并启动定时任务，请只选择可信的个人备份。

1. 退出旧版，确认没有运行中的任务。完整备份原数据目录，包括 `coco.sqlite`、`brain`、`workspaces` 和插件状态。不要删除原件。
2. 在 Windows PowerShell 中进入应用目录，运行 `.\Coco.exe --import-data`。在系统对话框中选择包含 `coco.sqlite` 的备份目录，例如旧版的 `.data` 副本。
3. Coco 在临时副本上检查数据库并执行必要的升级，确认通过后才启用该目录。它拒绝带运行锁、符号链接、团队归属或混合身份的数据，不会合并或覆盖现有目录。
4. 重新配置密钥并核对会话、插件与定时任务。导入不复制 `secrets/`，不迁移旧浏览器偏好，也不会重写历史消息中的绝对路径。保留备份以便回退。

默认位置是 Electron 用户数据目录下的 `data/`（Windows 为 `%APPDATA%\Coco\data`，macOS 为 `~/Library/Application Support/Coco/data`，Linux 为 `~/.config/Coco/data`）。开发者可用 `DATA_DIR` 指定单独的测试目录。不要让多个版本共享可写目录。

## 从源码构建

开发环境需要 Node.js 24 和 pnpm 10.30.3。在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

### 插件热重载

运行 `pnpm dev` 后，在「设置 → 扩展」中打开插件开关，首次开启会自动安装插件。启动时，Coco 会为已安装且启用的同名插件加载可信工作区 `packages/plugin-*/` 下的开发副本。保存 `web.js`、`web/`、`server.js`、`server/`、`contract.js` 或 `plugin.json` 后自动更新，无需刷新窗口。修改界面不会重新初始化插件后端。后端加载失败时请查看开发终端；修正后再次保存即可。

热重载不会改写已安装副本或锁文件。插件持久化状态仍使用当前数据目录，建议设置独立的 `DATA_DIR`。新增插件目录后请重启开发进程。技能文件不参与热重载，修改后仍需重新安装插件并重启。运行 `pnpm build && pnpm test:plugin-dev` 可在临时目录验证热重载。

### 编译与打包

`pnpm build && pnpm start` 启动编译版。运行 `pnpm package` 生成解包目录，或运行 `pnpm dist` 生成当前平台的安装包。产物位于 `release/`。CI 发布流水线会在配置 `CSC_LINK` / `WIN_CSC_LINK` 与 Apple 公证凭证时自动启用签名与公证；本地未配置凭证的构建不代表已完成签名或系统安装验收。
