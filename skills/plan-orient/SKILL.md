---
name: plan-orient
description: Find the current wave, blockers, and next useful work in a project using the Plan Board. Use when asked where the project stands or what to do next.
---

# Orient in a project plan

Use `bb plan-board where [project-id]` to read the current release and every wave. Use `--json` when you need epic or task details. Run `bb plan-board root [project-id]` to locate the source files, then read the relevant `plan/README.md` and `epics/README.md` for local rules.

The board is a read-only projection. A wave's member epics come from each epic's `wave` field. Archived epics still count toward completion and dependencies. A wave can have every epic done while its demonstration or cutoff remains open. Distinguish source `status` from the board's `displayStatus` and derived wave `status`.

For work guidance, use the board's `humanBlocked` and `actionable` counts. A `needs-human:` blocker with no actionable epic means the wave is blocked: name the human action and its source. If another epic or task can proceed, the wave is needs attention: name the available work and the parallel human wait. An epic with both a human-blocked task and an actionable task displays `warning` (`W`); an epic whose remaining tasks are all blocked displays `blocked` (`B`). A pending epic needs its epic and wave dependencies closed before it can start; tasks already pending or in progress in a started epic remain actionable even while a dependency is open. Do not treat the display status as a write to project YAML.

If a wave has `targetWeek`, report its `dueDate` (or only the week when the release has no `startDate`). A positive `lateDays` means the unfinished wave is past due: say how many days and name the first `cutFirst` items as the default way to recover.

Answer with the current checkpoint and one concrete next action. Prefer an unfinished gate on a completed wave, then actionable work in a warning wave, then other available work. When no work is actionable, report the human blocker. If the projection reports parse or reference errors, name them before recommending work; inspect the source and run the project's validator when available.

For prior agent work on a wave, open its **Sessions and agent** panel in the Plan Board. It lists threads explicitly linked to that wave, including archived ones. A thread created there is linked automatically; an older project thread needs a manual link. Do not infer a wave's threads from title matches alone.

Do not edit generated maps or infer dates and estimates from counts.
