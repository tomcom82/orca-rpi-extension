# Settings and capabilities

## Plugin settings

In Orca: **Settings → Plugins → RPI Runner**. These apply to every workspace.

| Setting | Key | Type | Default | Meaning |
| --- | --- | --- | --- | --- |
| **Agent** | `agent` | `claude` (Claude Code) or `codex` (Codex) | `claude` | The agent that runs each phase. Codex gets `$` instead of `/` before skill names. EGM is offered only with Claude Code. |
| **Open phases as** | `surface` | `chat` or `terminal` | `chat` | Where a new phase opens. |
| **Switch to the new chat** | `focus` | boolean | on | Focus the new chat or terminal when a phase starts (`--focus`). |
| **orca CLI path** | `orcaPath` | string | empty | Path to the `orca` CLI. Empty: RPI Runner looks in Orca.app (`/Applications/Orca.app/Contents/Resources/bin/orca`), `/opt/homebrew/bin/orca` and `/usr/local/bin/orca`; on Linux `~/.local/bin/orca-ide` and `/opt/{Orca,orca-ide,orca}/resources/bin/orca-ide`. |
| **Sync to galaxy server** | `galaxySync` | boolean | off | Send every local worktree's task documents to the galaxy. See [Galaxy sync](/runner/galaxy-sync.html). |
| **Galaxy server URL** | `galaxyUrl` | string | empty | The galaxy's address, such as `http://localhost:8787`. **Connect** in the Galaxy tab writes it too. |

Sync runs only when **Sync to galaxy server** is on, **Galaxy server URL** is set and an API key is saved.

## Stored elsewhere

| What | Where | Set in |
| --- | --- | --- |
| Galaxy API key | The OS key store, through Orca's secrets API. Never in the settings file. | Galaxy tab: **API key**, then **Connect** |
| Workflow, task directory, task text | Plugin storage, per workspace | Workspace tab |
| Auto-advance switches (on by default) | Plugin storage, per workspace | Auto-advance tab |
| Implement all outline phases back to back (off by default) | Plugin storage, per workspace | Auto-advance tab |
| **Sync this workspace** (on by default) | Plugin storage, per workspace | Galaxy tab |

## Capabilities

The manifest (`plugin/orca-plugin.json`) declares seven capabilities. RPI Runner runs as a trusted worker, so it also reads and writes files in the worktree and runs the `orca` and `gh` CLIs.

| Capability | RPI Runner uses it to |
| --- | --- |
| `workspace:read` | List workspaces and projects, and read the focused workspace's branch and path. |
| `workspace:write` | Act in a workspace, such as opening a task document in Orca's editor. |
| `agent:read` | See whether an agent in a worktree is working, and receive its done events for auto-advance and reviews. |
| `storage:own` | Keep its own data: per-workspace choices, launch times, synced tasks, pending reviews and start answers. |
| `settings:own` | Read the six settings above, and write **Galaxy server URL** on Connect. |
| `notifications:show` | Show "Started `<phase>`" or the error after an auto-advance. |
| `secrets:own` | Save the galaxy API key in the OS key store. |

## Manifest facts

| Field | Value |
| --- | --- |
| Plugin id | `rpi-runner` |
| Orca | 1.4.259 or later |
| Command | **RPI Runner: Start next phase** (`startNext`) |
| Shortcut | `Mod+Alt+N` |
| Events | `workspace.changed`, `agent.status.changed`, `workspace.created`, `workspace.removed` |
