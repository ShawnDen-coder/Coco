---

name: layout
description: Coco project skill for responsive layout, grouping, spacing, table overflow and alignment in chat, settings and plugin views.
---

# Layout in Coco

Compare the changed surface with its immediate neighbors in the running desktop app. Start with the host's response width, spacing, semantic type scale, and surface tokens in `apps/desktop/renderer/index.css`. Do not copy a separate dashboard shell into a message.

- Use one visual group per task. Keep the object and primary action together, put display controls on the trailing side, and reveal infrequent options on demand.
- Prefer spacing to decorative rules. Avoid stacking cards, toolbars and titles for the same object. Use the existing surface and field styles instead of hard-coded colors.
- Let controls wrap before their text collides. Keep close and recovery actions reachable. Reserve room for icons and pending states.
- For a wide table, scroll inside its region. Keep the transcript and composer within the viewport. Keep dates, counts and units together, and make truncated values available in full. Fit expanded details to the visible region.
- Check narrow containers, not just the window: a sidebar, inspector or larger font can shrink an answer independently.

Exercise the real component at normal width and at 320–375 px, in light and dark themes, with long Chinese and Latin values. Check both overflow dimensions and keyboard access to clipped content.
