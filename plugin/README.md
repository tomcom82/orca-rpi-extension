# RPI Runner

Start the next phase of a [HumanLayer skills workflow](https://docs.humanlayer.com/guide/skills-workflows)
in a new agent chat with one press. Phases run with the `rpi` skill; the PR step runs `describe-pr`.

| Workflow | Phases |
| --- | --- |
| RPI | research questions → research → design discussion → structure outline → implement → PR |
| PRD-Oriented | research questions → research → PRD → TDD → structure outline → implement → PR |
| Oneshot | implement (from the task) → PR |
| EGM | brainstorm → draft design → Goldfish review → implement (the design's plan) → PR |

- **Panel** (rocket icon, right sidebar): pick the workflow and the task directory. It lists the
  phases with the documents found for each and a **Start <phase>** button showing the exact
  prompt it sends (`/rpi research <dir>; flow: …`, `/rpi implement <dir>`, `/describe-pr`).
- **Status bar** `RPI ▶ <phase>`: press it to start that phase.
- **Shortcut** `Mod+Alt+N`, or the palette command *RPI Runner: Start next phase*.
- **Auto-advance** (the panel's Auto-advance tab; on by default, per workspace): one switch per
  phase that may move on by itself, such as *Research questions → Research* and *Research →
  Design discussion*. With a phase's switch on, once its document is saved and either its chat
  reports done or the document has gone 30 s unchanged, the next phase starts by itself. Every
  later phase ends with your sign-off, so it always waits for a press.

## Requirements

The phases run the `rpi` and `describe-pr` skills from [tomcom82/skills](https://github.com/tomcom82/skills):

```sh
npx skills add tomcom82/skills
```

The EGM workflow also needs the `egm` plugin in Claude Code:

```sh
claude plugin marketplace add google/elephant-goldfish-model
claude plugin install egm@egm
```

## How it decides the next phase

The worker reads `<workspace>/.agents/artifacts/<task>/` and `<workspace>/.humanlayer/tasks/<task>/`
for `NN-<kind>-*.md` (or `YYYY-MM-DD-<kind>.md`). A phase is done when its document exists
(`research-questions`, `research`, `design-discussion`, `prd` or `product-requirements`, `tdd` or
`tech-design`, `structure-outline` or `outline`); implement and PR write no such document, so they
count as done once started. The next phase is the one after the furthest done phase in the chosen
workflow, so skipping ahead never sends you back. The task directory defaults to the branch's
(`feature/x` → `.agents/artifacts/feature-x`, then `.humanlayer/tasks/feature-x`), then the
newest; "New task" asks for a description and lets the skill pick the directory, then follows
the one the skill writes to after the first launch (the branch's first, then the newest).
In an Orca multi-repo task folder (the root holds `.orca-task-folder.json`), Orca lists one
repository as the workspace while agents start at the task root. Orca opens and comments only on
files inside a workspace's own checkout, so a new task gets its directory inside that repository,
named in every prompt from the task root (`/rpi research gzac-weni/.agents/artifacts/<task>`), and
EGM's design doc goes to `gzac-weni/docs/designs/`. A `.agents` folder the plugin creates there
gets a `.gitignore` of `*`, as the RPI authors advise not committing the documents. Task directories the
skill already saved at the task root are still followed; their documents open in the system's
default app.

[EGM](https://github.com/google/elephant-goldfish-model) (Claude Code only, with `egm@egm`
installed; the picker hides it for Codex) writes fixed file names instead. Its prompts name the
task directory, so EGM's "New task" creates it itself before the first launch:
`.agents/artifacts/<branch>`, or on `main` the task's first words, with `-2`, `-3` … when taken. Each EGM prompt carries `EGM artifact directory: <task dir>`, so
its working files land in the task directory: `concepts_brief.md` finishes Brainstorm,
`design_draft.md` shows on Draft, and the stage reports (`critic_report.md` and the like) show on
Review. Draft is done when the design doc exists, which the prompt saves as
`docs/designs/<task dir name>.md` and the panel opens from there. Review runs `Step:
uninterrupted` and is done once `consolidated_review_report.md` exists. Implement asks the agent
to follow the design's Detailed Implementation Plan. No EGM phase advances by itself. Files of
phases outside the chosen workflow are listed under "Other".

Each phase starts as `orca agent launch --surface chat --prompt "/rpi …"`: the plugin host API can
only start agents in terminals, so the worker runs the `orca` CLI (`orca-ide` on Linux). The agent needs the `rpi` and
`describe-pr` skills installed. Settings → Plugins → RPI Runner picks the agent (Claude Code, or
Codex, which gets `$rpi` and `$describe-pr`), chat or terminal, whether to switch to the new chat,
and the CLI path.

## Adding a workflow

Add a `Workflow` to `WORKFLOWS` in `src/workflows.ts` with its phase ids in order, adding any new
phase to `PHASES` (title, a `doc` pattern for the document that marks it done or a `file`
pattern for fixed file names, the prompt that starts it, and `autoAdvance` when it needs no
sign-off). The panel and worker pick it up as is.

## Develop

```sh
orca plugin test .            # src/*.test.ts(x) in Node
orca plugin check .           # renders the panel with the worker per src/panel.check.ts
npx -p typescript tsc -p .    # type-check (src/node.d.ts covers the Node APIs used)
orca plugin dev watch .       # load into Orca; needs --approve <fingerprint> the first time
```
