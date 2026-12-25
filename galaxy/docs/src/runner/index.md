# How RPI Runner works

RPI Runner is an Orca plugin. It looks at the task directory of the focused workspace, works out the next phase of the chosen [workflow](/workflows/index.html), and starts that phase in a new agent chat with the right prompt.

## Where you find it

| Entry point | What it does | Page |
| --- | --- | --- |
| **RPI Runner** panel (rocket icon, right sidebar) | Graph, Artifacts, Workspace, Auto-advance and Galaxy tabs | [The panel](/runner/panel.html) |
| Status bar `RPI ▶ <phase>` | Starts the next phase | [Status bar and shortcut](/runner/status-bar.html) |
| `Mod+Alt+N`, or the command *RPI Runner: Start next phase* | Starts the next phase | [Status bar and shortcut](/runner/status-bar.html) |
| Auto-advance | Starts the next phase by itself after a phase that needs no sign-off | [Auto-advance](/runner/auto-advance.html) |
| **Start &lt;phase&gt;** on a galaxy planet | Asks RPI Runner to start that phase | [Galaxy sync](/runner/galaxy-sync.html#start-from-the-galaxy) |

All five run the same start routine, so they behave the same way.

## How it picks the next phase

1. Find the task directory: the one picked in the panel, else the branch's, else the newest. See [Task directories](/runner/task-directories.html).
2. Sort each file in it into a phase by its name: `03-research-auth.md` belongs to Research, `concepts_brief.md` to EGM's Brainstorm. See [File names](/reference/file-names.html).
3. A phase is **done** when its document exists. Implement and Pull request write no document, so they count as done once started. Implement also counts as done when every `## Phase N` heading of the structure outline is marked `## ✅ Phase N`, as after implementing in a chat outside RPI Runner.
4. The **next phase** is the one after the furthest done phase. Skipping ahead never sends you back: phases before the furthest done one that have no document show as *skipped*.

When every phase has started, there is no next phase and the status bar shows `RPI: all phases started`.

## How a phase starts

```text
startNext (Start button, status bar, shortcut, auto-advance or galaxy)
├─ refuse if a phase is already starting in this workspace
├─ pick the task directory and the next phase
├─ refuse if the first phase has no task description
├─ new task that needs a directory: create .agents/artifacts/<slug>
├─ record the launch (so a second trigger cannot start it twice)
├─ orca agent launch --agent <claude|codex> --worktree path:<workspace>
│                    --prompt "<prompt>" --surface <chat|terminal> --json [--focus]
│  └─ on failure: undo the record, show "Could not start <phase>: <reason>"
└─ if this phase may auto-advance: watch it until its document is finished
```

The Orca plugin API can only start agents in terminals, so RPI Runner calls the `orca` CLI instead. `--focus` is added unless **Switch to the new chat** is off.

### Messages you may see

| Message | Meaning |
| --- | --- |
| Focus a workspace first. | No workspace is focused in Orca. |
| A phase is already starting in this workspace. | A second press while the first start is still running. |
| Every phase of this workflow has already started. | Nothing left to start. Pick another task directory or workflow. |
| Describe the task in the RPI Runner panel before starting. | The first phase needs the **Task** text on the Workspace tab. |
| Could not start &lt;phase&gt;: … | The CLI failed. The reason follows, for example a missing CLI. |

## The prompt

Each phase has its own prompt, built from the workflow, the task directory and the agent. Claude Code calls skills with `/`, Codex with `$`:

| Phase | Prompt (Claude Code) |
| --- | --- |
| Research questions | `/rpi research questions <dir>; flow: <flow>` + your task |
| Research | `/rpi research <dir>; flow: <flow>` |
| Design discussion | `/rpi design discussion <dir>; flow: <flow>` |
| PRD | `/rpi make a PRD <dir>; flow: <flow>` |
| TDD | `/rpi make a TDD <dir>; flow: <flow>` |
| Structure outline | `/rpi make an outline <dir>` |
| Implement | `/rpi implement <dir>` (+ your task in Oneshot) |
| Pull request | `/describe-pr` |

`<flow>` names the workflow's phases after Research, up to Implement: `design discussion then outline then implement` for RPI, `PRD then TDD then outline then implement` for PRD-Oriented. `<dir>` is left out for a new task, so the skill picks the directory. EGM prompts call the `egm:egm-*` skills instead; see [Workflows](/workflows/index.html#phase-notes).

The panel shows the exact prompt under **Prompt** on the next phase's card.

## The orca CLI

RPI Runner uses **orca CLI path** from the settings. When that is empty, it uses the first of these that exists:

| OS | Paths, in order |
| --- | --- |
| macOS | `/Applications/Orca.app/Contents/Resources/bin/orca`, `/opt/homebrew/bin/orca`, `/usr/local/bin/orca` |
| Linux | `~/.local/bin/orca-ide`, then `/opt/Orca`, `/opt/orca-ide`, `/opt/orca` (each `…/resources/bin/orca-ide`) |

If none exists it tries `orca` (`orca-ide` on Linux, where `orca` is usually the GNOME screen reader). When the CLI is missing or answers something else, the error tells you to set **orca CLI path**.

## Settings

Six settings live in **Settings → Plugins → RPI Runner**: agent, how phases open, focus, CLI path, galaxy sync and galaxy URL. Per-workspace choices (workflow, task directory, task text, auto-advance switches, Sync this workspace) are saved by the panel. See [Settings and capabilities](/reference/settings.html).
