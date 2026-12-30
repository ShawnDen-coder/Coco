# Architecture

Coco has one Electron app. Production loads React from `coco://app/index.html` without an HTTP API. Vite serves renderer assets on loopback only in development.

## From the window to Pi

- `apps/desktop/main` owns windows, single-instance enforcement, credentials and resource serving. It verifies the sending window, top frame and URL before transferring a MessagePort.
- `apps/desktop/preload` exposes limited capabilities such as window controls and folder selection. The sandboxed renderer uses context isolation with Node integration disabled.
- `apps/desktop/renderer` uses oRPC over MessagePort. Reloading the window reconnects without restarting Pi. Events carry a monotonic `seq`; `serverEpoch` identifies the runtime generation. The renderer buffers deltas while loading a snapshot and resynchronizes after a gap.
- `apps/desktop/runtime` binds the router inside an Electron utility process. The Electron-independent `packages/runtime` owns Pi sessions, SQLite, approvals, audit, ChangeSets, plugins and scheduling. Shutdown stops scheduling, releases sessions, closes the database and releases the directory lock.

## Plugins and OpenUI

Only install trusted code. Process separation keeps the UI responsive; it does not sandbox malicious plugins. Installation accepts bundled plugins and directories authorized by the native picker. Manifest entries `server.js` and `web.js` remain compatible and run in the runtime and renderer respectively. Versioned resource URLs expose only verified renderer assets.

`packages/openui-catalog` defines component signatures and examples. Streaming and JSONL preserve raw text. The renderer uses `splitter.ts` and `BlockRegistry.tsx` for rendering and `renderer/lib/actions.ts` for actions.

## Dependency Checks

Run `pnpm check:boundaries`. The renderer may only import types from `@coco/runtime/rpc`, never Node, Pi, Electron or runtime implementations. Packages may not import apps. The domain kernel must not depend on transports or concrete connectors.
