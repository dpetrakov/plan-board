---
name: plan-management
description: Maintain release and wave plans with derived membership, dependencies, cutoff gates, and archive-aware status. Use when creating, moving, checking, or closing a wave.
---

# Manage releases and waves

Start with `bb plan-board root [project-id]` and read that project's `plan/README.md`, wave template or existing wave, and validator instructions. Local rules decide exact gate fields and commands.

Keep one source for each fact: an epic declares its `wave` and `stream`; wave membership and release totals are derived. A wave declares its goal, observable exit criteria, demonstration, dependencies, and gate evidence. A wave's status is calculated from all member epics, including archived ones, plus its gate. Do not write a manual status or a second epic list into a wave.

Use a wave dependency only when the later work cannot proceed before the earlier wave closes. Show the human what remains when epics are done but the wave gate is open. Preserve archived epics while calculating status and checking references.

When reviewing a wave, separate its recorded epic statuses from the board's operational status. `needs-human:` blockers plus zero actionable epics make the board show blocked; if other work can proceed, it shows needs attention. A pending epic needs closed dependencies before starting. A started epic's pending or in-progress tasks can continue across an open dependency; its final gate cannot close until the dependency does. Keep the human action visible alongside available work. Do not write these derived labels into wave YAML or change an epic's recorded status merely to match the board.

Time control is optional. A release may set `start_date: YYYY-MM-DD` (week 1 starts that day). A wave may set `target_week` (positive integer: the release week by whose end the wave should close), `appetite_days` (positive integer: budget in days; the project's plan rules say whether calendar or working days) and `cut_first` (ordered list of scope items to drop first when late). The board derives `dueDate` = start + target_week × 7 − 1 days and `lateDays` for a wave that is not closed after that date; without `start_date` only the week is shown. Set these fields only when the owner agrees on the schedule; never write `dueDate`, `lateDays` or other derived values into YAML. When a wave is late, propose cutting items from `cut_first` in order before moving `target_week`.

After a plan change, run the project's plan validator and regenerate its derived map if one exists. If either reports a mismatch, fix the source or the derivation before calling the change done. Do not close a gate without the evidence required by the local plan rules.
