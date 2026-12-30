# Installation & Data

GitHub Releases provide Windows (`.exe`), macOS (`.dmg`), and Linux (`.AppImage`) installers alongside `SHA256SUMS.txt`. All builds bundle Electron and the local runtime. When using an unpacked directory, keep all files alongside the executable. Configure a model provider in Settings on first launch. The optional ShotGrid plugin requires a separate CLI and account.

Builds produced without signing and notarization credentials trigger OS warnings: on Windows SmartScreen, choose "Run anyway"; on macOS, allow the app in Privacy & Security or run `xattr -cr /Applications/Coco.app`; on Linux, mark the AppImage executable first (`chmod +x Coco-*.AppImage`).

## Import an old personal profile

Import before the destination `data` directory exists. Only use trusted backups: the app loads their plugins and starts their scheduled jobs.

1. Quit the old app. Back up its entire data directory, including `coco.sqlite`, `brain`, `workspaces` and plugin state. Keep the original.
2. In PowerShell, run `.\Coco.exe --import-data` from the app directory. Choose the backup folder containing `coco.sqlite`, such as a copy of the old `.data` directory.
3. Coco validates and migrates a temporary copy before moving it into place. It refuses active locks, symbolic links, team or mixed owners, and existing destinations. It does not merge profiles.
4. Configure credentials again and check your sessions, plugins and schedules. Import excludes `secrets/` and old browser preferences. It does not rewrite absolute paths in historical messages. Keep your backup.

The default location is `data/` below Electron's user data directory (`%APPDATA%\Coco\data` on Windows, `~/Library/Application Support/Coco/data` on macOS, and `~/.config/Coco/data` on Linux). Developers can set `DATA_DIR` for isolated tests. Never share a writable directory between builds.

## Build from source

Install Node.js 24 and pnpm 10.30.3. Run the following from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

### Plugin hot reload

Run `pnpm dev` and turn on the plugin in Settings → Extensions. Coco installs it the first time you turn it on. For each installed, enabled plugin, Coco loads a temporary copy from the matching trusted workspace directory under `packages/plugin-*/`. Saving `web.js`, `web/`, `server.js`, `server/`, `contract.js` or `plugin.json` updates the running app without reloading the window. UI-only edits keep the plugin backend running. Check the development terminal for backend errors, then fix the source and save again.

Reloads leave the installed copy and lockfile intact. Persistent plugin state still uses the current data directory, so use a separate `DATA_DIR` for development. Restart the development process for new plugin directories. Skill files still require a plugin reinstall and restart. Run `pnpm build && pnpm test:plugin-dev` to test reloads in a temporary profile.

### Compile and package

Use `pnpm build && pnpm start` for a compiled build. Use `pnpm package` for an unpacked app or `pnpm dist` for an installer under `release/`. The release workflow automatically enables signing and notarization when `CSC_LINK` / `WIN_CSC_LINK` and Apple notarization secrets are configured; a local build without credentials does not establish signing or installation on a clean machine.
