# 形式化验证

Coco 对齐 `shotgrid-js-sdk` 的验证方式，为六块核心安全/一致性逻辑提供 **TLA+**（TLC 模型检测）与 **Lean 4**（定理证明）规范：

| 模型                 | 对应实现                                       | 验证性质                                                                                        |
| :------------------- | :--------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| `EventStream`        | `packages/runtime/src/event-stream.ts`         | `clearBuffer()` 保持 `seq` 单调递增、缓冲区有界、溢出间隙必触发 `resync_required`、重复事件拒绝 |
| `Approval`           | `packages/runtime/src/approval.ts`             | 仅 `approve` 允许执行、`deny` 与 `timeout` 必然阻断、`settle` 幂等且不可重开 `pending`          |
| `PersistentApproval` | `packages/runtime/src/domain/approvals.ts`     | 绑定 `scope` 与参数哈希，预像漂移转为 `superseded`，拒绝/过期/替代后阻断执行                    |
| `ChangeSet`          | `packages/runtime/src/domain/changesets.ts`    | 步骤崩溃或转为 `unknown` 后阻断依赖步骤并禁止盲目重试                                           |
| `SchedulerLease`     | `packages/runtime/src/domain/scheduler.ts`     | 同槽位最多入队一次、租约接管递增 `fencingToken`、过期令牌结算为空操作                           |
| `PluginLifecycle`    | `packages/runtime/src/domain/plugin-loader.ts` | 仅校验与策略通过且启用的插件可激活或提供 Web 资源，失败/卸载不留部分注册且禁止跨插件调用        |

## 环境要求

- **Java 21+**（运行 TLC）
- **TLC `tla2tools.jar` v1.7.4**（脚本会校验 SHA-256），放在 `~/.cache/coco-verify/tla2tools.jar` 或通过 `TLC_JAR` 指定
- **Lean 4**（版本锁定在 `verification/lean/lean-toolchain`：`v4.37.1`）

## 运行命令

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal:persistent-approval
pnpm formal:changeset
pnpm formal:scheduler-lease
pnpm formal:plugin-lifecycle
pnpm formal
```

所有检查均在 GitHub Actions（`.github/workflows/formal.yml`，在 `master` 上由 `.github/workflows/ci.yml` 串联调用）自动执行。
