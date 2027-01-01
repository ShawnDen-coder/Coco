# Agent-CLI Contract v1 & GenUI Integration

This specification defines how external Agent-friendly CLIs (modeled on `shotgrid-cli`) integrate with Coco's L1 connector, audit trail, progressive meta-tools, and dual-track Generative UI.

## 1. CLI Contract v1

Every compliant CLI binary must satisfy:

- **Offline discovery**
  - `commands --json` → `{ ok: true, data: CommandSummary[], meta }`
  - `inspect <path...> --json` → `{ ok: true, data: { effect, inputSchema, outputSchema, ... } }`
- **Strict JSON envelope separation (`--json`)**
  - Success (`exit 0`): single UTF-8 JSON document on `stdout`; empty `stderr`.
  - Failure (`exit != 0`): empty `stdout`; single `{ ok: false, error: { code, message, recovery? }, meta }` on `stderr`.
- **Bounded structured stdin (`-f -`)**
  - Max 1 MiB UTF-8, max depth 32, max 10,000 values (tested by `serializeBoundedStdinJson` in `packages/runtime/tests/fixtures/cli/cli-connector.ts`; deployed adapters enforce their own limits).
- **Safety flags**
  - `--no-input`: never block waiting for interactive TTY input.
  - `--read-only`: reject remote mutations with exit code `4`.
  - `--validate` / `-n --dry-run [--diff]` / `-y --yes`: explicit dry-run and confirmation semantics.
- **Semantic exit codes**
  - `0` ok, `2` invalid input, `3` auth required, `4` forbidden/read-only/confirmation required, `5` not found, `6` transient/timeout, `7` `WRITE_OUTCOME_UNKNOWN` (never auto-retry; attach read-only `error.recovery.command`).

Verify a new CLI before onboarding with:

```bash
node scripts/verify-cli-contract.mjs <executable> [--write-cmd arg1,arg2]
```

## 2. Dual-Track GenUI (`dataRef` + `uiHint`)

Structured CLI `--json` results never require the LLM to re-type large row arrays:

1. **Snapshot persistence**: Structured outputs (`result.data`) are stored in `DataSnapshotStore` returning a bounded `dataRef`.
2. **Compact LLM receipt**: The tool returns `{ ok, summary, dataRef, hasMore, uiHint, preview, meta }`.
3. **Tool result placement (`ToolUiHint`)**: Coco shows successful generic `table` results inside their tool calls, even with `pinned: true`. Expanding a call loads its snapshot via `orpc.dataRef.getPage`. To show a requested list in the answer, use `DataTable` with the final `dataRef`. Other pinned cards, including plugin widgets and recovery controls, retain their inline behavior.
4. **OpenUI composition**: For custom multi-part workflows, LLMs emit compact ` ```openui ` blocks referencing `dataRef` / `operationId` using:
   - `DataTable`, `KvList`, `SummaryChart`, `DiffCard`, `RecoveryCard`, `SchemaForm`.

## 3. Progressive Meta-Tools

At the start of each turn, Coco ranks enabled operations and session-selected MCP tools against the prompt. It declares up to eight direct plugin reads and eight MCP tools. Search `capability_search` by `query` or browse by `kind` and `offset` to find more. The latest matching MCP page loads for the next model step. See [capability discovery](rfc/0005-capability-discovery.md). When an operation covers a query, the model is instructed to prefer it over a generic URL fetch or shell command. For other operations, search `cli_catalog` with `effect: "read"`, inspect the schema, then use `cli_call`. A UI widget alone is not a query result. Explicit source requests and per-session MCP choices still apply. Report access denials instead of retrying through another client.

This is selection guidance, not a network filter. The host still checks live ownership and effective risk at execution time.

To keep LLM context constant across dozens of CLIs, `buildCliMetaTools` provides:

- `cli_catalog` — search/filter enabled operations by keyword, system, or effect.
- `cli_inspect` — fetch one operation's full `parameterSchema` on demand.
- `cli_preview` — compute authoritative runtime diffs, `preimageHash`, and `canonicalArgsHash`.
- `cli_call` — run reads through `DataSnapshotStore` + `uiHint`, and gate writes through `invokeGuardedOperation` (approval + CAS).

## 4. Audit & Correlation

Schema migration v5 (`slice5_cli_audit_correlation`) extends `audit_logs` with `session_id`, `tool_call_id`, `changeset_id`, `approval_id`, `cli_name`, `cli_version`, `command_path`, `mode`, `exit_code`, `duration_ms`, and `data_ref`. `scrubSecretValues` applies both key-name redaction and value-level secret scrubbing (`Bearer`, URL userinfo, query token params, and active credentials).
