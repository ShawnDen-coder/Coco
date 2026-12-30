# Formal Verification

Coco keeps lightweight **TLA+** (state-machine model checking via TLC) and **Lean 4** (machine-checked theorems) specifications for its six safety-critical invariants, mirroring the `shotgrid-js-sdk` workflow:

| Model                | Target Code                                    | Invariants / Theorems                                                                                                                          |
| :------------------- | :--------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| `EventStream`        | `packages/runtime/src/event-stream.ts`         | Monotonic `seq` across `clearBuffer()`, bounded ring buffer, strict gap detection (`needsResync`), duplicate rejection                         |
| `Approval`           | `packages/runtime/src/approval.ts`             | High-risk tool executes only when `approve`, `deny` and `timeout` block execution, `settle` is idempotent and never reopens `pending`          |
| `PersistentApproval` | `packages/runtime/src/domain/approvals.ts`     | Binds approval to `scope` and argument hash, supersedes on preimage drift, and blocks denied, expired, or superseded execution                 |
| `ChangeSet`          | `packages/runtime/src/domain/changesets.ts`    | Halts dependent steps and forbids blind retries once a step crashes or settles as `unknown`                                                    |
| `SchedulerLease`     | `packages/runtime/src/domain/scheduler.ts`     | At-most-once enqueue per slot, monotonic `fencingToken` takeover, and no-op settlement for stale tokens                                        |
| `PluginLifecycle`    | `packages/runtime/src/domain/plugin-loader.ts` | Verified, policy-approved activation, atomic teardown with no partial registration, web assets served only when enabled, no foreign invocation |

## Prerequisites

- **Java 21+** (for TLC)
- **TLC `tla2tools.jar` v1.7.4** (SHA-256 verified by `verification/check.mjs`), placed at `~/.cache/coco-verify/tla2tools.jar` or pointed to by `TLC_JAR`
- **Lean 4** pinned in `verification/lean/lean-toolchain` (`v4.37.1`)

## Commands

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal:persistent-approval
pnpm formal:changeset
pnpm formal:scheduler-lease
pnpm formal:plugin-lifecycle
pnpm formal
```

All checks run automatically in GitHub Actions (`.github/workflows/formal.yml`, invoked from `.github/workflows/ci.yml` on `master`).
