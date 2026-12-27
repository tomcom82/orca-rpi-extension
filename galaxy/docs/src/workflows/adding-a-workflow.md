# Adding a workflow

Workflows and phases are plain data in `plugin/src/workflows.ts`. Add a `Workflow` to `WORKFLOWS`, and any new phase to `PHASES`. The panel, the worker, the galaxy and these docs all read the same file.

## Steps

1. Add any new phases to `PHASES` (fields [below](#phase)).
2. Add the workflow to `WORKFLOWS` with its phase ids in order.
3. Add tests to `plugin/src/workflows.test.ts` for how its documents are classified and which phase comes next, then run them:

   ```sh
   cd plugin
   orca plugin test .
   npx -p typescript tsc -p .
   ```

4. Reload the plugin in Orca (`orca plugin dev watch .`, or install it again).
5. Rebuild and redeploy the galaxy. Its website imports `workflows.ts` to draw the phase pie and the **Start** button; a workflow it does not know is shown as RPI. The docs tables on [Workflows](/workflows/index.html) are rebuilt in the same image.

## Example

```ts
// plugin/src/workflows.ts
export const PHASES: readonly Phase[] = [
  // …
  {
    id: 'spike',
    title: 'Spike',
    short: 'spike',
    doc: /^spike(-|$)/,          // 02-spike-cache.md
    autoAdvance: true,           // no sign-off: may start the next phase by itself
    prompt: (ctx) => `${ctx.sigil}rpi research${ctx.taskDir ? ` ${ctx.taskDir}` : ''}; spike only`
  }
]

export const WORKFLOWS: readonly Workflow[] = [
  // …
  {
    id: 'spike',
    name: 'Spike',
    description: 'A quick spike, then implement and open the PR.',
    phases: ['spike', 'implement', 'pr']
  }
]
```

## Workflow

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | yes | Stored per workspace and sent to the galaxy. Keep it stable. |
| `name` | string | yes | Shown in the panel's **Workflow** picker and as the table heading on [Workflows](/workflows/index.html). |
| `description` | string | yes | *When to choose it*, shown under the picker. |
| `phases` | string[] | yes | Phase ids in order. Each must exist in `PHASES`. |
| `agents` | string[] | no | Agent kinds it runs on (`claude`, `codex`). Left out: all. The picker hides it for other agents. EGM sets `['claude']`. |
| `needsTaskDir` | `true` | no | Its prompts name the task directory, so **New task** creates `.agents/artifacts/<slug>` before the first launch. EGM sets it. |

The first workflow in `WORKFLOWS` is the default.

## Phase

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | yes | Unique. Lowercase letters, digits and `-`, at most 40 characters, or the galaxy cannot start it. |
| `title` | string | yes | Shown on the Graph card, the status bar and the galaxy: *Structure outline*. |
| `short` | string | yes | How the phase reads inside a flow (`flow: TDD then outline`) and in review prompts (`/rpi iterate the outline …`). |
| `doc` | RegExp | no | Matched against the lowercased slug after the `NN-` prefixes: `tdd-retries` for `03-tdd-retries.md`. End it with `(-\|$)` so `prd` does not match `prdx`. |
| `file` | RegExp | no | Whole file names in the task directory that belong to the phase: `^concepts_brief\.md$`. Checked before `doc`. |
| `done` | RegExp | no | Of the `file` matches, the one that marks the phase done. Without it, any match does. |
| `design` | `true` | no | Done when the task's design doc, `docs/designs/<task>.md`, exists. That doc is listed with this phase. |
| `autoAdvance` | boolean | no | Its result needs no sign-off, so [auto-advance](/runner/auto-advance.html) may start the phase after it. |
| `prompt` | `(ctx) => string` | yes | The prompt that starts the phase. |

A phase is done when, checked in this order:

| Phase has | Done when |
| --- | --- |
| `design` | The design doc exists |
| `done` | A file matching `done` exists |
| `doc` or `file` | Any matching file exists |
| none of these | RPI Runner started it (as Implement and Pull request) |

The Done-when column on [Workflows](/workflows/index.html) is generated from these fields. A plain `doc` pattern like `^(spike|probe)(-|$)` reads best there.

## Prompt context

`prompt(ctx)` gets:

| Field | Meaning |
| --- | --- |
| `sigil` | How the agent calls a skill: `/` in Claude Code, `$` in Codex. |
| `taskDir` | The task directory relative to where the agent starts, or `null` for a new task (the skill picks one). |
| `base` | The workspace relative to where the agent starts. `''` or missing, except in a [multi-repo task folder](/runner/task-directories.html#multi-repo-task-folders). |
| `flow` | The workflow in words for the `rpi` skill: the `short` names of the phases after `research` (all phases when there is none), without `pr`, joined by `then`. `research only` when at most one is left. |
| `task` | The task description. Only the first phase needs it; add it to that phase's prompt. |

The panel asks for a task description whenever a workflow's first phase is next, so put the task in the first phase's prompt.
