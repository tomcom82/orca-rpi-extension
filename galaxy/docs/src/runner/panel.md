# The panel

Open the **RPI Runner** panel from the rocket icon in Orca's right sidebar. It always shows the focused workspace. With no workspace focused it says *No workspace*.

The header holds the workspace name and a **Refresh** button that reads the task directory again. The panel also refreshes by itself when the workspace changes or an agent finishes.

Below the tabs, a green badge confirms a start (*Started Research in a new chat.*) and a red *Could not run* box shows any error.

| Tab | Use it to |
| --- | --- |
| [Graph](#graph) | See where the task stands and start the next phase |
| [Artifacts](#artifacts) | Open any file of the task directory |
| [Workspace](#workspace) | Pick the workflow and task directory, describe a new task |
| [Auto-advance](#auto-advance) | Turn auto-advance on or off per phase |
| [Galaxy](#galaxy) | Connect to a galaxy server |

## Graph

One card per phase of the workflow, top to bottom.

| Badge | Meaning |
| --- | --- |
| **✓ done** | Its document exists (or, for Implement and Pull request, it was started) |
| **▶ next** | The phase RPI Runner starts next |
| skipped | Before the furthest done phase, but without a document |
| pending | Not reached yet |

Each card lists the phase's documents; click one to open it in Orca.

The **next** phase's card holds:

- **Start &lt;phase&gt;**: starts it in a new chat. Hover to see the prompt. If you already started this phase and its document has not appeared yet, the button reads **Start &lt;phase&gt; again**, and the card says *Started 2 minutes ago; waiting for its document*.
- **Prompt**: a collapsible with the exact prompt the button sends.
- When the first phase still needs a task description, a link *Describe the task on the Workspace tab* takes the place of the button.

When every phase has started, a green box says *Every phase has started*. Keep iterating in the open chats, or pick another task.

## Artifacts

Every file in the task directory, grouped by phase, latest phase first. Each group shows its count: *Research (2)*. Files that belong to no phase of this workflow come last under **Other (n)**, such as `01-request-….md` or another workflow's documents. Click a file to open it.

EGM's design doc, `docs/designs/<task>.md`, is listed under Draft design. Documents at the root of a multi-repo task folder open in your system's default app, as Orca only opens files inside a workspace. See [Task directories](/runner/task-directories.html#multi-repo-task-folders).

## Workspace

| Field | What it does |
| --- | --- |
| **Workflow** | RPI, PRD-Oriented, Oneshot or EGM. Its description shows below. EGM is hidden when the agent is Codex. See [Workflows](/workflows/index.html). |
| **Task directory** | The task directories found in this workspace, newest first, and **New task**. See [Task directories](/runner/task-directories.html). |
| **Task** | Shown only while the first phase is next. Describe what should be researched and built. **⌘+Enter** starts the first phase. |

All three are saved per workspace. Picking **New task** starts afresh: RPI Runner stops following the directory of an earlier new task.

## Auto-advance

One switch per phase that may start the next phase by itself, labeled as the step it takes: *Research questions → Research*, *Research → Design discussion*. The switches are on by default and saved per workspace. Oneshot and EGM have none, so the tab says *No phase in this workflow advances on its own*.

Workflows with a structure outline (RPI, PRD-Oriented) also get **Implement all outline phases back to back**. It is off by default and saved per workspace.

How and when it advances: [Auto-advance](/runner/auto-advance.html).

## Galaxy

The connection to a galaxy server. See [Galaxy sync](/runner/galaxy-sync.html) for what is sent.

| Control | What it does |
| --- | --- |
| **Sync this workspace** | On by default. Off closes this workspace's tasks on the galaxy and sends nothing more from it. On again sends its tasks as new planets. |
| **Server URL** | The galaxy's address, such as `http://localhost:8787`. Connect saves it as the **Galaxy server URL** setting. |
| **API key** | Your `rpi_live_…` key. Once saved, the field stays empty and reads *Saved; type a new one to replace it*. |
| **Connect** | Checks the URL, saves the key in the OS keychain, saves the URL and sends every task again. |
| Status | *Sync is off* (turn on **Sync to galaxy server** in the settings), the server's error, **Connected as &lt;you&gt;**, or a hint. |
| **Log (n)** | The last 20 sync events, newest first, with the error count in the title. Repeats show as ×n. |
