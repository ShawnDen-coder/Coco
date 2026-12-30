# Verification

## Standard Checks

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

The smoke test launches Electron through Playwright with a temporary profile. It exercises MessagePort requests and events, plugin resources, attachments, reload and shutdown. Windows also tests encrypted storage with a dummy key and a simulated CLI. No live model or ShotGrid service is called.

On Windows, run `pnpm package`, then `pnpm test:e2e release/win-unpacked/Coco.exe` to check the unpacked app and settings. Use `xvfb-run -a pnpm smoke` on headless Linux.

## CI and Automated Releases

- **CI (`.github/workflows/ci.yml`)**: Runs SHA-256-verified `cog check` (via `.github/actions/setup-cog`), `pnpm check`, `pnpm check:boundaries`, `pnpm docs:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, plugin checks/tests, `xvfb-run -a pnpm smoke`, and Windows unpacked `test:e2e`. On pushes to `master`, it also calls the formal verification workflow.
- **Documentation (`.github/workflows/docs.yml`)**: Runs `pnpm docs:check` and `pnpm docs:build`, deploying `docs/dist` to GitHub Pages on pushes to `master`.
- **Release (`.github/workflows/release.yml`)**: Triggered after `CI` (including Windows E2E and formal checks) passes on `master`. It bumps versions atomically with `cog bump --auto` (keeping `apps/desktop/package.json` and `CHANGELOG.md` in sync), builds Windows/Linux/macOS installers with `SHA256SUMS.txt`, and publishes the GitHub Release. Manual `workflow_dispatch` without `tag` previews the bump without pushing or publishing.

## TLA+ and Lean 4 Formal Verification

Specs live under `verification/` and include six safety and consistency models:

- **`EventStream`** (`verification/tla/EventStream.tla` + `verification/lean/Model/EventStream.lean`)
  - Monotonic `seq` across `clearBuffer()`, bounded ring buffer, gap detection (`needsResync`), duplicate rejection
- **`Approval`** (`verification/tla/Approval.tla` + `verification/lean/Model/Approval.lean`)
  - Execution allowed only after `approve`, `deny`/`timeout` block execution, `settle` is idempotent and never reopens `pending`
- **`PersistentApproval`** (`verification/tla/PersistentApproval.tla` + `verification/lean/Model/PersistentApproval.lean`)
  - Binds approval to `scope` and argument hash, marks drifted preimages `superseded`, and blocks execution when denied, expired, or superseded
- **`ChangeSet`** (`verification/tla/ChangeSet.tla` + `verification/lean/Model/ChangeSet.lean`)
  - Halts dependent steps and forbids blind retries once a dispatched step crashes or settles as `unknown`
- **`SchedulerLease`** (`verification/tla/SchedulerLease.tla` + `verification/lean/Model/SchedulerLease.lean`)
  - At-most-once enqueue per slot, monotonic `fencingToken` takeover, and no-op settlement for stale tokens
- **`PluginLifecycle`** (`verification/tla/PluginLifecycle.tla` + `verification/lean/Model/PluginLifecycle.lean`)
  - Activates and serves web assets only for verified, policy-approved, enabled plugins with atomic teardown and no foreign op invocation

With Java 21, TLC `tla2tools.jar v1.7.4`, and Lean 4 (`verification/lean/lean-toolchain`) installed:

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal:persistent-approval
pnpm formal:changeset
pnpm formal:scheduler-lease
pnpm formal:plugin-lifecycle
pnpm formal
```

GitHub Actions (`.github/workflows/formal.yml`) runs standalone on PRs and non-`master` pushes, and is invoked by `ci.yml` on pushes to `master`.
