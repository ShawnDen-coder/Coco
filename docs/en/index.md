---
pageType: home
hero:
  name: Coco
  text: Personal Desktop Assistant on Pi
  tagline: One Electron desktop app hosting the local runtime, approval gates, plugin host, and scheduler with no standalone HTTP server.
  image:
    src: /coco-icon.png
    alt: Coco Logo
  actions:
    - theme: brand
      text: Download Releases
      link: https://github.com/ShawnDen-coder/Coco/releases/latest
    - theme: alt
      text: Get Started
      link: /en/deployment
    - theme: alt
      text: Architecture
      link: /en/architecture
features:
  - title: Pi-Native Runtime
    details: Reuses @earendil-works/pi-coding-agent inside an embedded utility process independent of Electron and React.
  - title: Security Baseline
    details: Sandboxed, context-isolated renderer over oRPC MessagePort; safeStorage-encrypted keys stripped from subprocess environments.
  - title: Trusted Plugins & OpenUI
    details: Checksum-verified dual-facet plugins, schema-synced OpenUI catalog, and approval/ChangeSet gates for risky writes.
  - title: Formal Verification
    details: Six TLA+ and Lean 4 models verify event streaming, approvals, ChangeSets, scheduler leases, and plugin lifecycles.
---

## First Launch

1. To migrate existing data, read [Installation & Data](/en/deployment) before first launch.
2. Download an installer from [GitHub Releases](https://github.com/ShawnDen-coder/Coco/releases/latest) or open `Coco.exe` in its complete unpacked folder.
3. Configure [Models & Keys](/en/providers) in Settings and start a conversation.

Closing the last window stops the app and scheduler. No server deployment, product login, or separate Node.js installation is required.

## Developer Entry

- [Architecture](/en/architecture): process boundaries, MessagePort RPC, and plugins.
- [Verification](/en/verification): local checks, CI release gating, and six formal specs.
