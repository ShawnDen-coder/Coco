# Formal Verification

Coco keeps lightweight **TLA+** (state-machine model checking via TLC) and **Lean 4** (machine-checked theorems) specifications for its two safety-critical invariants, mirroring the `shotgrid-js-sdk` workflow:

| Model         | Target Code                            | Invariants / Theorems                                                                                                                 |
| :------------ | :------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| `EventStream` | `packages/runtime/src/event-stream.ts` | Monotonic `seq` across `clearBuffer()`, bounded ring buffer, strict gap detection (`needsResync`), duplicate rejection                |
| `Approval`    | `packages/runtime/src/approval.ts`     | High-risk tool executes only when `approve`, `deny` and `timeout` block execution, `settle` is idempotent and never reopens `pending` |

## Prerequisites

- **Java 21+** (for TLC)
- **TLC `tla2tools.jar` v1.7.4** (SHA-256 verified by `verification/check.mjs`), placed at `~/.cache/coco-verify/tla2tools.jar` or pointed to by `TLC_JAR`
- **Lean 4** pinned in `verification/lean/lean-toolchain` (`v4.37.1`)

## Commands

```bash
pnpm formal:stream
pnpm formal:approval
pnpm formal
```

All checks also run automatically in GitHub Actions (`.github/workflows/formal.yml`).
