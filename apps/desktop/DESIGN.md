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

Use the six Tailwind roles in [renderer/index.css](./renderer/index.css) for desktop and plugin UI. Values below are CSS pixels at the default preference and a 16px root.

| Role               | Size / line | Use                                           |
| ------------------ | ----------- | --------------------------------------------- |
| `text-caption`     | 11 / 16.5   | Group labels, timestamps, badges              |
| `text-footnote`    | 12 / 18     | Supporting text, tooltips, dense tables       |
| `text-subheadline` | 13 / 19.5   | Settings rows, controls, menus, sidebar, code |
| `text-body`        | 14 / 21     | Body text, messages                           |
| `text-headline`    | 16 / 24     | Dialog titles, secondary headings             |
| `text-title`       | 18 / 24     | Page titles, primary Markdown headings        |

- `App` sets `data-font-size` before paint. The five preferences set the document's `--ui-font-size` to the equivalent of 12–16px. Preserve the stored keys `compact`, `default`, and `large` for 13–15px. Never scale the root, layout, or a portal separately.
- Use the default Inter stack with system CJK fallbacks. Use `font-mono` (JetBrains Mono) for code and `tabular-nums` for changing numbers. Heading tracking comes from the role.
- Keep ordinary labels and menu options at 400, including selected options. Indicate selection with a background or check mark. Use `font-medium` (500) for groups and `font-semibold` (600) for titles.
- Use `leading-row` for compact sidebar rows, `leading-composer` for the draft, and `leading-reading tracking-reading` for conversation text. Keep the existing normal and wide reading columns.
- Use static role classes in plugin source. The welcome heading scales separately; weather instruments keep fixed display sizes. Do not introduce arbitrary sizes for normal text.
- Run `pnpm test` for role and preference checks. Run `pnpm build` then `pnpm test:e2e` to verify actual Electron metrics and persistence.

## 4. Layout & Copy Restraint

- **Let spacing show grouping**: tighter inside groups (`4px`), looser between groups (`24px`).
- Omit redundant section descriptions, read-only badges, self-explanatory helper boxes, and filler subtitles.
- Prefer left-aligned reading rhythm over arbitrary centering.

## 5. Text Selection & Touch Ergonomics

- UI chrome defaults to `user-select: none` for a native desktop feel.
- Reading surfaces (assistant prose, user messages, thinking streams, tool output, code blocks, approval previews) explicitly opt in via `data-text-selectable`.
- Mobile icon buttons maintain comfortable touch targets (`40px–44px` on small screens, compact `32px` on desktop).
- Respect `prefers-reduced-transparency` and `prefers-reduced-motion`.
