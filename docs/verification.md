# 测试与形式化验证

## 常规门禁

```bash
pnpm check
pnpm check:boundaries
pnpm docs:check
pnpm typecheck
pnpm test
pnpm plugin:check:all && pnpm plugin:test
pnpm build
pnpm smoke
```

冒烟测试通过 Playwright 启动真实的 Electron 窗口，使用临时配置与数据目录，检查 MessagePort 请求、事件、插件资源边界、附件导入、窗口刷新和退出。Windows 还会用假密钥和模拟 CLI 检查系统加密与子进程启动。测试不调用真实模型或 ShotGrid 服务。

在 Windows 上运行 `pnpm package`，再运行 `pnpm test:e2e release/win-unpacked/Coco.exe` 检查解包版和设置面板。无显示器的 Linux 环境使用 `xvfb-run -a pnpm smoke`。

## CI 与自动发布流程

- **CI（`.github/workflows/ci.yml`）**：在 PR 与推送 `master` 时执行固定版本 `cog check`（经 `.github/actions/setup-cog` 校验 SHA-256）、`pnpm check`、`pnpm check:boundaries`、`pnpm docs:check`、`pnpm typecheck`、`pnpm test`、`pnpm build`、插件契约与测试、`xvfb-run -a pnpm smoke` 以及 Windows 解包版 `test:e2e`；仅在 `master` 推送时串联调用全套形式化验证。
- **文档站（`.github/workflows/docs.yml`）**：执行 `pnpm docs:check` 与 `pnpm docs:build`，在 `master` 推送后部署至 GitHub Pages。
- **发布（`.github/workflows/release.yml`）**：在 `master` 的 `CI`（含 Windows E2E 与形式化验证）全部通过后触发，自动通过 `cog bump --auto` 同步 `apps/desktop/package.json` 与 `CHANGELOG.md`、构建 Windows/Linux/macOS 安装包并生成 `SHA256SUMS.txt` 发布到 GitHub Releases。手动 `workflow_dispatch` 不填 `tag` 时仅预览版本号与变更说明，不推送也不发版。

## TLA+ 与 Lean 4 形式化验证

规范位于 `verification/` 目录，包含以下 6 套安全与一致性模型：

- **`EventStream`**（`verification/tla/EventStream.tla` + `verification/lean/Model/EventStream.lean`）
  - 验证 `clearBuffer()` 不重置 `seq`、缓冲区有界、溢出间隙必触发 `resync_required`、重复事件拒绝
- **`Approval`**（`verification/tla/Approval.tla` + `verification/lean/Model/Approval.lean`）
  - 验证仅 `approve` 允许执行、`deny` 与 `timeout` 必然阻断、`settle` 幂等且不可重开 `pending`
- **`PersistentApproval`**（`verification/tla/PersistentApproval.tla` + `verification/lean/Model/PersistentApproval.lean`）
  - 验证持久化审批绑定 `scope` 与参数哈希，预像漂移转为 `superseded`，拒绝/过期/替代后均阻断执行
- **`ChangeSet`**（`verification/tla/ChangeSet.tla` + `verification/lean/Model/ChangeSet.lean`）
  - 验证写步骤派发前落盘、崩溃或异常转为 `unknown` 后阻断依赖步骤并禁止盲目重试
- **`SchedulerLease`**（`verification/tla/SchedulerLease.tla` + `verification/lean/Model/SchedulerLease.lean`）
  - 验证同槽位最多入队一次、租约接管递增 `fencingToken`、过期令牌结算操作为空操作
- **`PluginLifecycle`**（`verification/tla/PluginLifecycle.tla` + `verification/lean/Model/PluginLifecycle.lean`）
  - 验证仅校验与策略通过且启用的插件可激活或提供 Web 资源，失败/卸载不留部分注册且禁止跨插件越权调用

本地安装 Java 21、TLC `tla2tools.jar v1.7.4` 与 Lean 4（版本锁定在 `verification/lean/lean-toolchain`）后运行：

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal:persistent-approval
pnpm formal:changeset
pnpm formal:scheduler-lease
pnpm formal:plugin-lifecycle
pnpm formal
```

GitHub Actions 工作流 `.github/workflows/formal.yml` 会在 PR 与非 `master` 推送时独立运行，`master` 推送时由 `ci.yml` 统一串联执行。
