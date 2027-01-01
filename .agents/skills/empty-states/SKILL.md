---

name: empty-states
description: Coco project skill for empty results, no matches, setup, loading, expired data and recoverable errors in desktop tables, conversations and plugins.
---

# Empty states in Coco

Identify what the host actually knows before choosing the message. Use the wording skill for copy. Keep the explanation and recovery action beside the affected content.

| Evidence                                          | What to show                                                                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Nothing selected                                  | A labeled picker, not an error or a fabricated example.                                            |
| Waiting for data                                  | A status announcement. Do not flash an empty result.                                               |
| Successful empty page                             | Say which scope or page is empty. Keep previous-page navigation available.                         |
| Local filter hides every row                      | Name the filter scope and offer to clear it without a new query.                                   |
| Missing connection                                | Link to the owner's settings through a local action. Never render a credential form in the answer. |
| Reference expired, access changed, or read failed | Remove inaccessible data. Explain the next safe step without guessing a cause.                     |
| Write outcome unknown                             | Keep the target locked. Offer verification, never automatic resubmission.                          |

Distinguish missing fields from explicit nulls and zero. Never broaden a project or filter to avoid an empty state. Verify the recovery action on an isolated fixture, including focus and draft preservation.
