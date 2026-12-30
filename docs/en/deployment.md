# Installation & Data

On Windows, use the installer or keep the complete unpacked directory alongside `Coco.exe`. Both include Electron and the runtime. The optional ShotGrid plugin requires a separate CLI and account.

## Import an old personal profile

Import before the destination `data` directory exists. Only use trusted backups: the app loads their plugins and starts their scheduled jobs.

1. Quit the old app. Back up its entire data directory, including `coco.sqlite`, `brain`, `workspaces` and plugin state. Keep the original.
2. In PowerShell, run `.\Coco.exe --import-data` from the app directory. Choose the backup folder containing `coco.sqlite`, such as a copy of the old `.data` directory.
3. Coco validates and migrates a temporary copy before moving it into place. It refuses active locks, symbolic links, team or mixed owners, and existing destinations. It does not merge profiles.
4. Configure credentials again and check your sessions, plugins and schedules. Import excludes `secrets/` and old browser preferences. It does not rewrite absolute paths in historical messages. Keep your backup.

The default location is `data/` below Electron's user data directory, usually `%APPDATA%\Coco\data` on Windows. Developers can set `DATA_DIR` for isolated tests. Never share a writable directory between builds.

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

Use `pnpm build && pnpm start` for a compiled build. Use `pnpm package` for an unpacked app or `pnpm dist` for an installer under `release/`. A local build does not establish signing or installation on a clean machine.
