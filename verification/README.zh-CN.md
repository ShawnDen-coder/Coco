# 形式化验证

Coco 对齐 `shotgrid-js-sdk` 的验证方式，为两块核心安全/一致性逻辑提供 **TLA+**（TLC 模型检测）与 **Lean 4**（定理证明）规范：

| 模型          | 对应实现                               | 验证性质                                                                                        |
| :------------ | :------------------------------------- | :---------------------------------------------------------------------------------------------- |
| `EventStream` | `packages/runtime/src/event-stream.ts` | `clearBuffer()` 保持 `seq` 单调递增、缓冲区有界、溢出间隙必触发 `resync_required`、重复事件拒绝 |
| `Approval`    | `packages/runtime/src/approval.ts`     | 仅 `approve` 允许执行、`deny` 与 `timeout` 必然阻断、`settle` 幂等且不可重开 `pending`          |

## 环境要求

- **Java 21+**（运行 TLC）
- **TLC `tla2tools.jar` v1.7.4**（脚本会校验 SHA-256），放在 `~/.cache/coco-verify/tla2tools.jar` 或通过 `TLC_JAR` 指定
- **Lean 4**（版本锁定在 `verification/lean/lean-toolchain`：`v4.37.1`）

## 运行命令

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal
```

GitHub Actions（`.github/workflows/formal.yml`）会在 PR 和推送时自动安装固定版本 Lean 与 TLC 并执行全部验证。
