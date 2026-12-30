# Starting phases

You can start your own task's next phase from the galaxy. RPI Runner in the owner's Orca starts it as its own **Start** button would, in a new agent chat in that worktree.

## Start the next phase

1. Open the task's [planet](/galaxy/planets.html).
2. Press **▶ Start &lt;next phase&gt;** in the side panel.
3. The panel shows "Waiting for RPI Runner to start `<phase>` in `<worktree>`…". RPI Runner checks for start requests every 10 seconds while Orca runs.
4. When the phase starts, the planet turns blue (agent working). If RPI Runner refuses, the panel and a toast say why.

The button offers the phase after the task's furthest done phase. It does not show when:

| Situation | Why |
| --- | --- |
| You are not the task's owner | Only the owner starts a phase: the agent runs in their Orca. The panel says "Only `<owner>` can start `<phase>`." |
| The task has no done phase yet | The first phase needs a task description, which you give in Orca. |
| An agent in the worktree is working | Wait for it to finish. |
| Every phase is done | There is nothing to start. |
| A start request is already waiting | One request waits at a time per task. |

## Why RPI Runner refuses

RPI Runner checks the request against the worktree as it is in Orca right now:

| Reason shown | What to do |
| --- | --- |
| RPI Runner follows `<other dir>` in this worktree, not `<taskDir>`; pick it in the RPI Runner panel. | The panel's Workspace tab has another task directory selected. Select this one in Orca, then press Start again. |
| `<phase>` is not the next phase; RPI Runner offers `<phase>`. | The task moved on since the page loaded. Press Start again on the phase now shown. |
| Every phase of this task has already started. | Nothing to do. |
| `<phase>` needs a task description; start it in the RPI Runner panel. | Type the task in the panel's Workspace tab and start it there. |
| Any launch error, such as the Orca CLI not being found | Fix it in Orca. See [How it works](/runner/). |

A refused request is answered once. Press Start again to send a new one.

## Requirements

- The task owner's Orca is running, with **Sync to galaxy server** on and connected. Requests wait on the server until then.
- The worktree is still open in Orca.
- You are signed in to the galaxy with the key whose name owns the task, the same name RPI Runner syncs as. Anyone else signed in sees the request waiting and why RPI Runner refused one, but cannot start a phase.
