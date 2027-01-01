# Testing & formal verification

Choose the behavior you need to verify first. **A package build is not an installation test. Simulated calls cannot establish permission to write to a live site.** Start with the site checks for documentation. For execution changes, test failure paths and duplicate requests too.

## Choose checks by change

| Change                | Run first                                   | What to look for                                                                                               |
| --------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Pages and navigation  | `pnpm docs:check`, `pnpm docs:build`        | Matching heading, fence and table structures across languages. Pages and static assets resolve under `/Coco/`. |
| Packages and imports  | `pnpm check:boundaries`                     | The renderer does not import server code. Pure draft logic does not depend on the database.                    |
| Plugins               | `pnpm plugin:test`, `pnpm plugin:check:all` | Shipped entry points load, declarations validate and invalid inputs fail.                                      |
| Tool selection        | `pnpm eval:tools`                           | Offline cases select expected capabilities. This is not a live model accuracy score.                           |
| Windows and transport | `pnpm build && pnpm smoke`                  | Playwright opens Electron and checks ports, events, attachments, plugin assets, reload and exit.               |

Before committing, run these from the root of a [configured checkout](/en/development):

```sh
pnpm check
pnpm check:boundaries
pnpm docs:check
pnpm typecheck
pnpm test
pnpm build
pnpm plugin:check:all
pnpm plugin:test
pnpm smoke
```

Run `pnpm test:coverage` to measure Vitest coverage of host sources and Node test coverage of loaded plugin distribution files separately. The reports have different denominators. Neither includes desktop smoke tests or live service calls.

On headless Linux, use `xvfb-run -a pnpm smoke`. On Windows, run `pnpm package` followed by `pnpm test:e2e release/win-unpacked/Coco.exe` to check the unpacked app and settings. Smoke tests use temporary data directories. Windows credential and CLI checks use fake keys and mock commands, not live models or business sites.

## Replay resource workspace edge cases

```sh
pnpm plugin:build
pnpm exec vitest run resource-draft.test.ts resource-workspace.test.ts resource-schema.test.ts
pnpm exec vitest run resource-context.test.ts shotgrid-resource.test.ts
```

- **Drafts and workspaces**: conflicts must not overwrite user input, acceptance must be undoable, late receipts must preserve later edits and unknown outcomes must not retry. See the [date example](/en/execution).
- **Dynamic fields**: a neutral fixture introduces 13 changes at three points. Of 39 combinations, 12 unrelated changes should each dispatch once. The other 27 have incompatible rules or insufficient evidence and must not dispatch.
- **Model requests**: real Pi sessions with a simulated transport compare request bodies for small and large directories and check for restricted fields. This does not measure live reasoning quality, tokens or billing.
- **ShotGrid**: `shotgrid-provider.test.ts` replays `project-shapes.json` through the production provider, runtime and RPC. The read-only sample retains standard field types, value shapes, sample sizes and whether a detail was read, not the original records. `project-cli.mjs` generates all values. The desktop smoke test also uses a simulated CLI. Neither test contacts a site. A separate test covers the SDK adapter. Set `COCO_SG_SDK_FIXTURES` to the absolute path of `verification/fixtures/shotgrid` in the [public SDK](https://github.com/ShawnDen-coder/shotgrid-js-sdk) to replay sanitized samples. A test-only adapter uses a simulated CLI to check scopes, types, relations and details. It does not verify live authorization or dynamic writes. For ordinary operations in the shipped plugin, see `shotgrid-integration.test.ts`.

## What the six formal models cover

The [TLA+ and Lean specifications](https://github.com/ShawnDen-coder/Coco/tree/master/verification) describe abstract states and invariants. TLC searches a configured finite state space for counterexamples. Lean checks theorems about the models. Neither directly proves the entire TypeScript implementation.

| Model                | Key property                                                                                                                        | Run separately                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `EventStream`        | Sequence numbers survive buffer clearing. The buffer stays bounded, gaps trigger resync and duplicates are rejected.                | `pnpm formal:stream`              |
| `Approval`           | Only approval permits execution. Denial and timeout block it. Repeated settlement cannot reopen it.                                 | `pnpm formal:approval`            |
| `PersistentApproval` | Scope and argument digest bind approval. A changed original value invalidates it.                                                   | `pnpm formal:persistent-approval` |
| `ChangeSet`          | Record before dispatch. Unknown outcomes block dependent steps and blind retries.                                                   | `pnpm formal:changeset`           |
| `SchedulerLease`     | Enqueue at most once per slot. Takeover advances the token. Stale tokens cannot settle.                                             | `pnpm formal:scheduler-lease`     |
| `PluginLifecycle`    | Validation, policy and enablement govern activation. Cleanup leaves no partial registrations. Unauthorized cross-plugin calls fail. | `pnpm formal:plugin-lifecycle`    |

Install Java 21 or later, TLC `tla2tools.jar` v1.7.4 and the Lean 4 version pinned in `verification/lean/lean-toolchain`. Put the JAR in `~/.cache/coco-verify/` or set `TLC_JAR` to the file path. `pnpm formal` runs all six models. The script verifies the JAR's SHA-256.

## Which checks lead to publication?

- `ci.yml` checks commits, builds, plugins and desktop behavior on pull requests and pushes to `master`. `formal.yml` runs separately on pull requests and non-main pushes. Main branch CI calls it directly.
- `docs.yml` builds the site separately. Deployment to GitHub Pages follows a push to `master`. Local preview does not publish.
- After successful main branch CI, `release.yml` derives a version from Conventional Commits, updates `apps/desktop/package.json` and `CHANGELOG.md`, and builds installers and checksums. A manual run without `tag` previews only. See the [workflows](https://github.com/ShawnDen-coder/Coco/tree/master/.github/workflows) for exact conditions.
