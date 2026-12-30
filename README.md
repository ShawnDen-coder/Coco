<p align="center">
  <img src="apps/desktop/public/coco-icon.png" alt="Coco app logo" width="128" />
</p>

# Coco

Coco is a single-user Electron desktop assistant built on [Pi](https://github.com/earendil-works/pi). Sessions, tools, approvals, plugins and scheduled jobs run on your computer. Model requests and connected services still require network access.

## Run Coco

On Windows, run the setup executable or open `Coco.exe` in the complete unpacked folder. Open **Settings → Models** to enter your DeepSeek API key. You do not need a local web server, Node.js, pnpm or an environment file to run the packaged app. Optional plugins may need their own CLI and account.

Coco stores personal data in the Electron user data directory under `data/`. Closing the last window shuts down the runtime and scheduler. To import a personal backup, read [Installation & Data](docs/en/deployment.md) **before first launch**.

## Develop

Use Node.js 24 and pnpm 10.30.3 from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

- `apps/desktop`: Electron main process, sandboxed React renderer, preload and utility-process adapter. Vite serves the renderer on loopback only during development.
- `packages/runtime`: Pi sessions, SQLite, scheduler, approvals, audit, plugins and the typed oRPC router. MessagePort carries requests and event streams. No HTTP API listens for clients.
- `packages/openui-catalog` and `packages/plugin-sdk`: shared component definitions and plugin contracts. The bundled ShotGrid and Weather plugins remain independently installable JavaScript packages.

| Command                                                   | Purpose                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm build && pnpm start`                                | Compile and open the desktop app without Vite                            |
| `pnpm package` / `pnpm dist`                              | Build an unpacked app / installer for the host platform under `release/` |
| `pnpm check` / `pnpm check:boundaries` / `pnpm typecheck` | Check formatting, imports and TypeScript                                 |
| `pnpm test`                                               | Run Vitest                                                               |
| `pnpm plugin:check:all && pnpm plugin:test`               | Validate plugin contracts and run plugin tests                           |
| `pnpm smoke`                                              | Launch the built Electron app with a temporary profile                   |
| `pnpm test:e2e release/win-unpacked/Coco.exe`             | Exercise a Windows package, including settings and the CLI shim          |
| `pnpm docs:build`                                         | Build and check both language editions of the docs                       |

See [Architecture](docs/en/architecture.md) and [Verification](docs/en/verification.md). Do not point a development build at the only copy of your data.
