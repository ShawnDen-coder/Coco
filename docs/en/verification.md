# Verification

## Standard Checks

```bash
pnpm check
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm plugin:check:all && pnpm plugin:test
pnpm build
pnpm smoke
```

The smoke test launches Electron through Playwright with a temporary profile. It exercises MessagePort requests and events, plugin resources, attachments, reload and shutdown. Windows also tests encrypted storage with a dummy key and a simulated CLI. No live model or ShotGrid service is called.

On Windows, run `pnpm package`, then `pnpm test:e2e release/win-unpacked/Coco.exe` to check the unpacked app and settings. Use `xvfb-run -a pnpm smoke` on headless Linux.

## TLA+ and Lean 4 Formal Verification

Specs live under `verification/` and include these safety invariants:

- **`EventStream`** (`verification/tla/EventStream.tla` + `verification/lean/Model/EventStream.lean`)
  - Monotonic `seq` across `clearBuffer()`, bounded ring buffer, gap detection (`needsResync`), duplicate rejection
- **`Approval`** (`verification/tla/Approval.tla` + `verification/lean/Model/Approval.lean`)
  - Execution allowed only after `approve`, `deny`/`timeout` block execution, `settle` is idempotent and never reopens `pending`

With Java 21, TLC `tla2tools.jar v1.7.4`, and Lean 4 (`verification/lean/lean-toolchain`) installed:

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal
```

GitHub Actions (`.github/workflows/formal.yml`) installs the pinned versions of Lean and TLC and runs all formal checks on PRs and pushes.
