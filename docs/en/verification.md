# Verification

## Standard Checks

```bash
pnpm check
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
```

## TLA+ and Lean 4 Formal Verification

Specs live under `verification/` for Coco's two safety-critical invariants:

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
