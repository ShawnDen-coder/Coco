---

name: motion
description: Coco project skill for interaction feedback, pending states, transitions and reduced motion in desktop and plugin UI.
---

# Motion and feedback in Coco

Start with the user action and what must stay still. Compare the nearest interaction in the chat or settings UI. Reuse the host Button, icon sizes and transition timings from `apps/desktop/renderer/components/ui`. Do not add animation dependencies or a second motion system.

- Acknowledge a click immediately. Keep labels and hit areas stable while waiting. Show progress on the specific row or control; announce pending and failed operations in text too.
- Animate a state change only when it clarifies what changed. Prefer a short opacity or transform transition to moving surrounding content. Do not animate the transcript on replay.
- Preserve the composer, keyboard focus and scroll anchor. A slow response must not reopen a closed view or replace a newer selection. Tie the response to its initiating session, scope and request.
- Respect the reduced-motion rules in `apps/desktop/renderer/index.css`. The state must remain clear with transitions and spinning indicators disabled.

Verify immediate, slow, failed and superseded responses. Use keyboard activation and Playwright's reduced motion emulation. Report which transitions and focus targets you observed.
