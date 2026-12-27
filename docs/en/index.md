# Coco

Coco is a minimal single-container personal AI agent built on **`@earendil-works/pi-coding-agent`**, **Hono**, **oRPC**, **React 19**, and **Tailwind CSS v4**.

## Quick Start

```bash
cp .env.example apps/server/.env
# Set COCO_ACCESS_TOKEN and at least one provider API key (or sign in with OAuth in the Web UI)
pnpm install
pnpm dev
```

- Web dev server: `http://localhost:5173` (loads `react-grab` in dev mode only)
- API dev server: `http://localhost:3000`
- Production mode: `pnpm build && pnpm --filter @coco/server start` → `http://localhost:3000`

## Guide

- [Architecture](/en/architecture): Pi-first design, AST boundaries, and OpenUI seams
- [Providers & Subscriptions](/en/providers): Codex / Gemini OAuth login and runtime API keys
- [Deployment & Config](/en/deployment): `varlock` env schema and Podman container setup
- [Verification](/en/verification): Vitest, smoke checks, and TLA+ / Lean 4 formal models
