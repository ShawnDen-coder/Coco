# Installation & data

**New installation?** Download the app. **Upgrading in place?** Quit and back up the original data directory first. **Importing a backup?** Follow the import steps before the first launch. Once Coco creates the destination, it cannot import into it.

## Install the desktop app

Choose the file for your system and processor from [GitHub Releases](https://github.com/ShawnDen-coder/Coco/releases/latest). Compare its checksum with `SHA256SUMS.txt` on the release page. The app includes Electron and the local runtime. You do not need Node.js or a separate server.

| System  | File        | How to run it                                                                 |
| ------- | ----------- | ----------------------------------------------------------------------------- |
| Windows | `.exe`      | Run the installer. For an unpacked build, keep every file next to `Coco.exe`. |
| macOS   | `.dmg`      | Mount the image and drag Coco into Applications.                              |
| Linux   | `.AppImage` | Make the downloaded file executable and run it directly.                      |

For example, in your Linux downloads directory, substitute the actual filename:

```sh
sha256sum Coco-*.AppImage
chmod +x Coco-*.AppImage
```

Unsigned or unnotarized builds may trigger system warnings. Verify the source, version and checksum first. Do not allow an unverified app to run. Follow your organization's policy on managed devices.

[Connect a model](/en/providers) and [try a query](/en/workflows). Closing the last window quits the app and stops scheduled work. For a source build, see [Development](/en/development).

## Find the active data directory

Identify the directory you need to back up. Coco chooses in this order:

1. An explicit `DATA_DIR` selects a dedicated directory. Do not point it at your home directory, Pi's `.pi` or a directory another instance is writing to.
2. An existing nonempty `data/` under Electron's user data directory stays in use. On Windows this is usually `%APPDATA%\Coco\data`.
3. New installations use `~/.coco/` by default, or `%USERPROFILE%\.coco` on Windows.

If the old directory is nonempty and the new location contains `coco.sqlite`, startup stops. Back up both copies and set `DATA_DIR` to the one you want. Coco does not merge them.

| Location                           | Contents and precautions                                                                                                                             |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `coco.sqlite`                      | Local state, approvals, audit records, plugin settings and encrypted plugin credentials. Copying only the database misses sessions and plugin files. |
| `AGENTS.md`, `brain/`              | Personal instructions, working files and memory. The older `brain/AGENTS.md` still works.                                                            |
| `agent/sessions/`, `agent/skills/` | Pi JSONL sessions and personal skills. SQLite stores session metadata such as pinned state.                                                          |
| `secrets/`                         | Model credentials protected by the desktop app. Do not share this directory or commit backups.                                                       |

Coco does not automatically load standalone Pi CLI settings, ancestor instructions, shared skills, extensions or prompt templates. Separate directories prevent accidental loading. They do not sandbox file access by authorized tools.

## Upgrade in place

Close all Coco windows, wait for tasks to finish and back up the entire directory, including `workspaces/` and plugin state. Install the new version and start it with the original data location.

On the first applicable upgrade, Coco locks the directory and moves its own `brain/.pi/` to `agent/`. If both exist, compare the sessions and backups before making changes. Do not delete one just to get past startup. To roll back, restore the complete pre-upgrade backup with the older app. Do not open the upgraded database with an old version.

## Import a backup into a new location

Import only a trusted personal backup. **Plugins load and scheduled jobs may resume after import.** The destination must not exist. Do not create an empty folder first.

1. Quit the old app and copy its entire data directory. Keep the original.
2. Run the following from the new app's directory. This Windows PowerShell example uses a new destination.

```powershell
$env:DATA_DIR = Join-Path $HOME "Coco-Imported"
.\Coco.exe --import-data
```

3. In the system picker, select the backup folder directly containing `coco.sqlite`. Coco checks and upgrades a temporary copy. A runtime lock, symbolic links, team ownership or mixed identities stop the import.
4. Reconnect models and plugins. Check sessions, plugin state and schedules. Import excludes `secrets/`, plugin connections, `backups/` and old browser preferences. It does not rewrite absolute paths in old messages.

This example sets `DATA_DIR` for the current terminal only. Specify the same path on subsequent launches or Coco will use its normal directory selection rules.
