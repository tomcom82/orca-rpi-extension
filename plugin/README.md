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

## Install a specific version

Each release is a tag (`v0.2.0`, `v0.1.1`, …). The plugin lives in `plugin/`, which Orca cannot
install straight from a Git URL, so clone the tag and install the folder:

```sh
git clone --branch v0.1.1 --depth 1 https://github.com/tomcom82/orca-rpi-extension
orca plugin install ./orca-rpi-extension/plugin
```

Orca lists what the plugin may access and asks you to approve it before anything is installed.

| Tag | What it is |
| --- | --- |
| `v0.1.1` | RPI Runner without the galaxy sync; Orca 1.4.248 or later |
| `v0.2.0` | Adds the galaxy sync (see below); Orca 1.4.259 or later |

## How it decides the next phase

The worker reads `<workspace>/.agents/artifacts/<task>/` and `<workspace>/.humanlayer/tasks/<task>/`
for `NN-<kind>-*.md` (or `YYYY-MM-DD-<kind>.md`). A phase is done when its document exists
(`research-questions`, `research`, `design-discussion`, `prd` or `product-requirements`, `tdd` or
`tech-design`, `structure-outline` or `outline`); implement and PR write no such document, so they
count as done once started. Implement also counts as started once the structure outline marks every
phase heading ✅, as after implementing in a chat outside RPI Runner; PR is then the next phase. The next phase is the one after the furthest done phase in the chosen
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
the CLI path, and the galaxy sync below.

## Galaxy sync

RPI Runner can send every worktree's task documents to a [galaxy server](../galaxy/README.md),
where a lead sees all worktrees as planets, reads the documents and comments on them. It is off by
default; while it is off, RPI Runner sends nothing and works as described above.

- **Settings**: **Sync to galaxy server** (the switch) and **Galaxy server URL**
  (`http://localhost:8787` for the local demo).
- **Galaxy tab** in the panel: paste the API key from `npm run keys -- create --name <you>` and
  press **Connect**. The key goes to Orca's secret storage (the OS keychain), not to the settings.
  The tab shows "Connected as <you>" or the server's error, and a log of recent sync events.
- **Per workspace**: **Sync this workspace** in the Galaxy tab, on by default. Switching it off
  closes the workspace's tasks on the galaxy and sends nothing more from it; switching it on again
  sends its tasks as new planets (closed tasks stay closed, as an archive).
- **What it sends**, every 15 s and when an agent finishes: for each worktree except a project's
  main checkout, the top-level `.md` files of each task directory (and EGM's design doc), plus the
  task's project, worktree, branch, workflow, furthest phase, whether it is ready for review,
  whether an agent in the worktree is working (sent as soon as one starts or stops), and its result. Only changed documents are sent. A task is ready when its phase needs your sign-off
  and its agent reported done (or the document went 30 s unchanged). Once the PR phase has started,
  the result is the pull request Orca linked to the worktree (no `gh` login needed), else the
  one `gh pr view` finds there (needs `gh` logged in with access to the repository); asked every
  two minutes until one is known; before
  that, an EGM task whose implement phase has started links its design doc on the galaxy. Removing a worktree closes its task on the server.
- **Reviews come back** as an iterate chat: every 10 s RPI Runner asks the server for sent reviews
  of its tasks. It writes the comments to `<task dir>/reviews/<doc>-<id>.md`, waits until no agent
  in that worktree is working and no earlier review there is still with its agent, then starts a new chat with `/rpi iterate the <phase> <task dir>;
  apply the review in <file>`. When that chat finishes with the document changed, the revision is
  sent and the comments show resolved. Review files are never sent back.
- **Start from the galaxy**: a planet's **Start <next phase>** button asks RPI Runner to start
  that phase. On the next inbox poll (within 10 s, while Orca runs) RPI Runner starts it exactly as
  its own Start button would: same prompt, same chat, same check that no start is already under
  way. If that is not the phase it would start now (another task directory is chosen in the panel,
  or the phase already started), it refuses, and the galaxy shows why. A new task still starts in
  Orca, as it needs a task description.
- **Permissions**: the sync adds `secrets:own` (for the API key), so Orca asks to approve the
  plugin again on update, even while the sync stays off.
- **Switch off**: turn off **Sync to galaxy server**. The sync stops at once: no timers, no requests.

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
