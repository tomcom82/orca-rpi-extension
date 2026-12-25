# Status bar and shortcut

Three ways to start the next phase without opening the panel. All three do exactly what the panel's **Start** button does.

## Status bar

| Status bar shows | When | Press it to |
| --- | --- | --- |
| `RPI ▶ <phase>` | A phase is next | Start that phase. The tooltip shows the prompt: *Start: /rpi research …* |
| `RPI ▶ <phase>`, tooltip *Open the RPI Runner panel to describe the task first* | The first phase is next and needs a task description | Nothing starts (*Describe the task in the RPI Runner panel before starting.*); describe it on the panel's Workspace tab first |
| `RPI: all phases started` (green check) | Every phase of the workflow has started | Nothing to start |
| (hidden) | No workspace is focused | |

The status bar item updates whenever the workspace changes, an agent finishes or a phase starts.

## Shortcut and command

| | |
| --- | --- |
| Shortcut | `Mod+Alt+N` (⌘⌥N on macOS, Ctrl+Alt+N elsewhere) |
| Command palette | *RPI Runner: Start next phase* |

Both work only while a workspace is focused. They answer *Started &lt;phase&gt;.* or the reason nothing started, such as *Every phase of this workflow has already started.* All messages are listed in [How it works](/runner/index.html#messages-you-may-see).

## Notifications

Phases started by [auto-advance](/runner/auto-advance.html) show an Orca notification from **RPI Runner**: *Started Research*, or the error when the start failed.
