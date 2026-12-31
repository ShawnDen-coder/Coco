# Installation & Data

GitHub Releases provide Windows (`.exe`), macOS (`.dmg`), and Linux (`.AppImage`) installers alongside `SHA256SUMS.txt`. All builds bundle Electron and the local runtime. When using an unpacked directory, keep all files alongside the executable. Configure a model provider in Settings on first launch. The optional ShotGrid plugin requires a separate CLI and account.

Builds produced without signing and notarization credentials trigger OS warnings: on Windows SmartScreen, choose "Run anyway"; on macOS, allow the app in Privacy & Security or run `xattr -cr /Applications/Coco.app`; on Linux, mark the AppImage executable first (`chmod +x Coco-*.AppImage`).

## Import an old personal profile

Import before the destination `data` directory exists. Only use trusted backups: the app loads their plugins and starts their scheduled jobs.

1. Quit the old app. Back up its entire data directory, including `coco.sqlite`, `brain`, `workspaces` and plugin state. Keep the original.
2. In PowerShell, run `.\Coco.exe --import-data` from the app directory. Choose the backup folder containing `coco.sqlite`, such as a copy of the old `.data` directory.
3. Coco validates and migrates a temporary copy before moving it into place. It refuses active locks, symbolic links, team or mixed owners, and existing destinations. It does not merge profiles.
4. Configure credentials again and check your sessions, plugins and schedules. Import excludes `secrets/` and old browser preferences. It does not rewrite absolute paths in historical messages. Keep your backup.

New installations use `~/.coco/` (`%USERPROFILE%\.coco` on Windows). Existing installations keep their original `data/` folder under Electron's user data directory, such as `%APPDATA%\Coco\data` on Windows. This preserves absolute paths and credentials. Set `DATA_DIR` to select a separate root. If both locations contain profiles, explicitly choose one. Coco never merges them. Never share a writable directory between builds.

Before upgrading, close Coco and back up the whole data directory. On first start Coco holds the profile lock and moves only its own `brain/.pi/` to `agent/` in the same profile. If both agent directories exist, startup stops without overwriting either. Check your backup before resolving the conflict. Coco does not migrate the standalone Pi CLI profile. To roll back, restore the complete pre-upgrade backup.

- Use `AGENTS.md` for personal instructions. Existing `brain/AGENTS.md` files still apply. The working directory and memory stay in `brain/`.
- Sessions live in `agent/sessions/`. Coco loads personal skills from `agent/skills/` and enabled plugin skills. It does not automatically load shared home or ancestor skills, instructions, CLI extensions or prompt templates. Manage plugins and MCP servers in Settings → Extensions.
- The desktop app still uses OS-backed secure storage for credentials under `secrets/`, separate from instructions and sessions. Profile isolation is not a filesystem sandbox.

## Build from source

Install Node.js 24 and pnpm 10.30.3. Run the following from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

### TypeScript plugins

Copy `examples/plugin-hello-ts/` to `packages/plugin-<name>/` without `dist/` or `node_modules/`. Update the package name and the identities in `src/plugin.json` and `src/contract.ts`. Register the directory in `pnpm-workspace.yaml` and run `pnpm install`. All plugins and examples in the repository use this build process.

- Share operation IDs, inputs and result types in `src/contract.ts`. Declare operations with the SDK in `src/server.ts` and validate all inputs at runtime. Use host-provided React and `TypedRendererPluginHost` in `src/web.tsx`. Do not import a React runtime or server modules.
- For a plugin with only MCP and hooks, see `examples/plugin-mcp-hooks-demo/`. The build compiles `src/hook-guard.mts` to `dist/hook-guard.mjs` and copies `mcp.json`, `hooks.json` and `skills/`. Reference the emitted file name in the hook configuration.
- Run `pnpm typecheck` to check types, `pnpm plugin:build` to compile plugins and `pnpm plugin:test` to rebuild and test the artifacts. Put tests in `tests/*.test.mjs`. Import the emitted entry points from `dist/` and test both a successful call and invalid input.
- For manual installation or distribution, use only the plugin's `dist/` directory. It contains native ESM entry points, metadata and assets. It needs no TypeScript runtime. Existing JavaScript plugins still load from their original directories.

### Plugin hot reload

`pnpm dev` builds TypeScript plugins and watches `src/`. On compilation or static check failure, the previous `dist/` stays active. Fix the error and save again. Use `pnpm plugin:watch` for plugin-only development. Do not run both watchers at once.

Run `pnpm dev` and turn on the plugin in Settings → Extensions. Coco installs it the first time you turn it on. For each installed, enabled plugin, Coco loads a temporary copy from the matching trusted workspace directory under `packages/plugin-*/`. After you edit the UI, server, contract or manifest under `src/`, Coco loads the next successful build without reloading the window. For legacy JavaScript plugins, Coco still watches the original directory. UI-only edits keep the plugin backend running. Check the development terminal for backend errors, then fix the source and save again.

Reloads leave the installed copy and lockfile intact. Persistent plugin state still uses the current data directory, so use a separate `DATA_DIR` for development. Restart the development process for new plugin directories. Skill files still require a plugin reinstall and restart. Run `pnpm build && pnpm test:plugin-dev` to test reloads in a temporary profile.

### Compile and package

Use `pnpm build && pnpm start` for a compiled build. Use `pnpm package` for an unpacked app or `pnpm dist` for an installer under `release/`. The release workflow automatically enables signing and notarization when `CSC_LINK` / `WIN_CSC_LINK` and Apple notarization secrets are configured; a local build without credentials does not establish signing or installation on a clean machine.
