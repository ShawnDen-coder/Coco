# Coco Web Design Baseline

Synthesized from Lody's `@lody/ui` component rules (see [lody-design-rules.md](./docs/lody-design-rules.md)), Cuvii's Typography note, and tutuMochi's anti-AI-slop principles.

## 1. Material Contract

- **Floating surfaces own frosted glass**: Only vibrancy rails and floating layers (`Sidebar`, `InspectorPanel`, `header`, floating `composer`, `popover`, `SettingsDialog` sheet) use `backdrop-filter`.
- **Cards lift cleanly**: In-flow containers (`ToolCard`, `ThinkingBlock`, code blocks, settings groups) use `.coco-surface-card` — quiet lifted surface with hairline border, **no nested backdrop blur**.
- **One card per record group**: Related rows share one card with subtle **inset row hairlines** (`mx-3.5`), never a box around every single row.
- **One recessed field well**: Every input or search bar uses `.coco-field-well` with a bare inner `<input>`/`<textarea>`; focus rings live on the wrapper only (never double-bordered).
- **Single-owner disabled state**: Apply `opacity: 0.45` once on the disabled control owner; never dim children separately.

## 2. Color Restraint

- Pure **graphite neutral** palette (Dark `#141416` / `#ededef`, Light `#f5f5f7` / `#18181b`) with subtle monochrome tonal ambient sheen.
- No blue/purple gradients, neon glows, or decorative shadows.
- Semantic color is reserved strictly for status that requires attention: amber (approval/warning), red (error/destructive), emerald (connected/success).

## 3. Typography & Reading Measure

- System font stack: SF Pro / PingFang SC / SF Mono.
- Fine-grained Agent UI scale (beyond Tailwind's 12/14/16 default):
  - `11px` — section labels, metadata hints, keycaps
  - `12px` — timestamps, filenames, badges
  - `13px` — sidebar rows, tool calls, compact controls
  - `14px` — panel headers, setting rows, user bubble
  - `15px` — assistant prose (`line-height: 1.72`, tight headings `-0.02em`)
- **CJK reading measure**: `max-width: min(40ic, 100%)` (wide mode `min(56ic, 100%)`) so each line stays around ~40 Chinese characters as font size changes.
- Use `tabular-nums` for timestamps, durations, and counts.

## 4. Layout & Copy Restraint

- **Let spacing show grouping**: tighter inside groups (`4px`), looser between groups (`24px`).
- Omit redundant section descriptions, read-only badges, self-explanatory helper boxes, and filler subtitles.
- Prefer left-aligned reading rhythm over arbitrary centering.

## 5. Text Selection & Touch Ergonomics

- UI chrome defaults to `user-select: none` for a native desktop feel.
- Reading surfaces (assistant prose, user messages, thinking streams, tool output, code blocks, approval previews) explicitly opt in via `data-text-selectable`.
- Mobile icon buttons maintain comfortable touch targets (`40px–44px` on small screens, compact `32px` on desktop).
- Respect `prefers-reduced-transparency` and `prefers-reduced-motion`.
