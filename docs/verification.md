# 测试与形式化验证

## 常规门禁

```bash
pnpm check
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
```

## TLA+ 与 Lean 4 形式化验证

规范位于 `verification/` 目录，聚焦两块核心安全与一致性模块：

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
