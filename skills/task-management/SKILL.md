---
name: task-management
description: Maintain YAML epics and their tasks, statuses, acceptance evidence, and archive placement. Use when decomposing an epic, changing task state, or checking whether an epic can close.
---

# Manage epics and tasks

Run `bb plan-board root [project-id]` and read the project's `epics/README.md`, `_template.yaml`, and any local task instructions before editing. Use the Plan Board to find the epic and open its YAML file. The board never writes the work records.

An epic owns its wave, stream, dependencies, status, and tasks. Size epics for substantial work: open a new epic only for at least five tasks and a noticeable slice of the result. Put a small one-off change into a fitting existing epic as an extra task, or into the project's debt epic, instead of a new one- or two-task epic. Follow a stricter local rule when the project has one. Define tasks when work starts, with an observable result and acceptance criteria. A pending epic may have no tasks; an in-progress epic needs a checkable task list. Keep task IDs stable and unique across the active catalog and archive.

`blocked` needs a specific reason. `done` needs every task closed and the local gate passed with evidence. Move a closed epic to the archive using the project's documented procedure; archived work remains in dependency and progress calculations. Never hide an unfinished epic in the archive.

Use a `needs-human:` reason only for a concrete human action; state what the person must do. If an in-progress epic has both a human-blocked task and work that can continue, keep its recorded status and report both paths. The board displays it as `warning` (`W`); if all unfinished tasks are blocked, it displays `blocked` (`B`). A wave with such a blocker is blocked only when no epic is actionable; otherwise it requires attention. These are read-only board labels, not new YAML status values. Follow the project's own allowed reason prefixes and stricter status rules.

After editing, run the project's validator. Report the changed status, the next task or remaining gate, and the verification result. Read the project's own skill or conventions for any stricter acceptance, audit, or release rule.
