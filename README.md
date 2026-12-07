# Plan Board for bb

**Your plan is already in Git. Give it a board.**

See what can start, what’s blocked, and what needs a human decision without leaving [bb](https://getbb.app/). Click a task to jump to its exact line in YAML. Link a bb thread to the wave it belongs to so the work is easy to pick up again.

[**Try the example ↓**](#try-it-with-the-example) · [**Use your own plan ↓**](#use-your-own-plan) · [**Apache 2.0**](LICENSE)

<img src="docs/images/plan-board.png" width="640" alt="Plan Board in bb showing release progress, a wave waiting on a person, and the task blocking launch">

*In the example, the feedback form is built. The next wave is blocked until someone approves the final copy.*

## Why Plan Board?

- **Know what can move.** Follow releases, waves, epics, and tasks in one view. See dependencies and review gates before starting the next wave.
- **Go from a blocker to the source.** “Needs human” stands out from other blockers. Click through to the task in its YAML instead of hunting for the right file.
- **Keep the work with the plan.** Link bb threads to their waves. Finished epics can move to the archive and still count toward release progress.

Plan Board is a **read-only view of your plan files**. Edit YAML and review changes in Git as usual. bb stores the selected source and thread links separately.

## Try it with the example

**Requirements:** bb 0.46.1 or later and Node.js 22+ for a source install.

From the root of this repository:

```sh
npm ci
bb plugin build
bb plugin install . --yes
```

1. Add [`examples/getting-started`](examples/getting-started) as a bb project, or select that folder as the plan source for a test project.
2. Open **Plan** in bb. In **W-02**, expand **EP-002**.
3. Click **Approve the public launch**. It opens the [task in its source YAML](examples/getting-started/epics/EP-002.yaml#L10). **W-01** shows how an archived epic still counts.

<details>
<summary>See where that click lands</summary>

![The bb file preview highlights the blocked task at line 10 of EP-002.yaml](docs/images/plan-source.png)

</details>

## Use your own plan

Point the Plan panel at the project checkout or choose a source folder on its bb host. Start from the [example files](examples/getting-started) if you don’t have a plan yet.

| Files | What they describe |
| --- | --- |
| `plan/releases/*.yaml` | Releases and optional start dates |
| `plan/waves/*.yaml` | Waves, dependencies, and demo or cutoff gates |
| `epics/**/*.yaml` | Epics, their wave and stream, and individual tasks |
| `epics/archive/*.yaml` | Completed epics, still included in progress and dependency checks |

Use `blocked_reason: 'needs-human: approve the final copy'` to mark a task that needs a person, not more implementation. The board computes its view without overwriting status in YAML. Projects can use their own validators.

<details>
<summary>CLI, language, and development</summary>

### CLI

```sh
bb plan-board where [project-id] --json
bb plan-board root [project-id]
bb plan-board connect <project-id> /absolute/path/to/plan
bb plan-board auto <project-id>
```

The optional process-board view uses a separate `processes.yaml` configuration. It is not required for wave planning.

### Language

English by default. Choose Russian in the Plan panel’s language selector. The choice is stored on the current device and the bb window reloads to apply it. The board keeps text from your YAML as written. To use Russian on the server and CLI, start their process with `PLAN_BOARD_LANG=ru`.

### Development

```sh
npm ci
npm run typecheck
npm test
```

See the [release checklist](docs/release.md) and [security policy](SECURITY.md).

</details>
