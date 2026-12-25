# Task directories

A task directory holds one task's documents: the research, the design, the outline and so on. RPI Runner reads it to decide which phase is next.

## Where they live

Task directories sit under two roots inside the workspace:

| Root | Used by |
| --- | --- |
| `.agents/artifacts/<task>/` | The `rpi` skill. New task directories go here. |
| `.humanlayer/tasks/<task>/` | Older HumanLayer tasks |

Only files directly inside the task directory count. Subfolders, such as `reviews/`, are ignored.

## Which one is used

The panel's **Task directory** picker lists every task directory found, newest first, plus **New task**. RPI Runner uses the first that applies:

1. The one you picked, while it still exists.
2. The branch's: the branch name with `/` turned into `-`, so `feature/login` → `.agents/artifacts/feature-login`, then `.humanlayer/tasks/feature-login`.
3. The newest task directory.
4. None: a new task.

### New task

Pick **New task**, describe it, and start. What happens next depends on the workflow:

| Workflow | Where the documents go |
| --- | --- |
| RPI, PRD-Oriented, Oneshot | The prompt names no directory, so the skill picks one. RPI Runner then follows the directory written to since the first launch: the branch's first, else the newest. |
| EGM (needs a task directory) | RPI Runner creates `.agents/artifacts/<slug>` before the first launch and names it in every prompt. |
| Any, in a multi-repo task folder | Same as EGM: RPI Runner creates the directory inside the workspace. See [below](#multi-repo-task-folders). |

The `<slug>` is the branch name with `/` → `-`. On `main` or `master` it is the first five words of the task, lowercased, with every run of other characters turned into `-`, at most 40 characters. When that directory exists, `-2`, `-3` … is added.

```text
branch feature/retry-queue        → .agents/artifacts/feature-retry-queue
main, task "Add a retry queue to the mailer" → .agents/artifacts/add-a-retry-queue-to
```

## How files are sorted into phases

1. **Fixed names first.** EGM's files: `concepts_brief.md` (Brainstorm), `design_draft.md` (Draft design), the named stage reports such as `critic_report.md` and `consolidated_review_report.md` (Goldfish review).
2. **Numbered names.** Any number of `digits-` prefixes, then a slug, then `.md`, case-insensitive: `03-research-auth.md`, `2026-11-14-research.md`, `01-02-PRD.md`. The slug after the prefixes is matched against each phase: `research-questions…` → Research questions, `prd…` or `product-requirements…` → PRD, and so on.
3. **Everything else** shows under **Other** on the Artifacts tab, as do documents of phases outside the chosen workflow.

The exact rules per phase are in the [workflow tables](/workflows/index.html) and in [File names](/reference/file-names.html).

EGM's final design is not in the task directory. It is saved as `docs/designs/<task directory name>.md` in the workspace, and marks Draft design done.

## Multi-repo task folders

In an Orca multi-repo task folder, the root holds `.orca-task-folder.json` and one checkout per repository. Orca lists one repository as the workspace, but agents start at the task root. RPI Runner detects this when the marker is in the workspace or its parent folder.

| What | Behaviour |
| --- | --- |
| Roots searched | The workspace's `.agents/artifacts` and `.humanlayer/tasks`, then the task root's (`../.agents/artifacts/…`). |
| New task | Gets its directory inside the workspace's repository, because Orca opens and comments only on files inside a workspace's own checkout. |
| Prompts | Name paths from the task root: `/rpi research my-repo/.agents/artifacts/<task>`. EGM's design doc goes to `my-repo/docs/designs/`. |
| `.gitignore` | A `.agents` folder RPI Runner creates there gets a `.gitignore` of `*`, as the RPI authors advise not committing the documents. An existing one is left alone. |
| Task directories at the task root | Still followed. Their documents open in the system's default app (`open` on macOS, `xdg-open` on Linux). |
