# 测试与形式化验证

## 常规门禁

```bash
pnpm check
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm plugin:check:all && pnpm plugin:test
pnpm build
pnpm smoke
```

冒烟测试通过 Playwright 启动真实的 Electron 窗口，使用临时配置与数据目录，检查 MessagePort 请求、事件、插件资源边界、附件导入、窗口刷新和退出。Windows 还会用假密钥和模拟 CLI 检查系统加密与子进程启动。测试不调用真实模型或 ShotGrid 服务。

在 Windows 上运行 `pnpm package`，再运行 `pnpm test:e2e release/win-unpacked/Coco.exe` 检查解包版和设置面板。无显示器的 Linux 环境使用 `xvfb-run -a pnpm smoke`。

## TLA+ 与 Lean 4 形式化验证

规范位于 `verification/` 目录，包含以下安全与一致性模型：

- **`EventStream`**（`verification/tla/EventStream.tla` + `verification/lean/Model/EventStream.lean`）
  - 验证 `clearBuffer()` 不重置 `seq`、缓冲区有界、溢出间隙必触发 `resync_required`、重复事件拒绝
- **`Approval`**（`verification/tla/Approval.tla` + `verification/lean/Model/Approval.lean`）
  - 验证仅 `approve` 允许执行、`deny` 与 `timeout` 必然阻断、`settle` 幂等且不可重开 `pending`

本地安装 Java 21、TLC `tla2tools.jar v1.7.4` 与 Lean 4（版本锁定在 `verification/lean/lean-toolchain`）后运行：

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal
```

GitHub Actions 工作流 `.github/workflows/formal.yml` 会在 PR 与推送时自动运行全套形式化验证。
