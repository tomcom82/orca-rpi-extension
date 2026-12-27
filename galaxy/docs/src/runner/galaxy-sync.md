# Galaxy sync

RPI Runner can send every worktree's task documents to a [galaxy](/galaxy/index.html), where your team sees all tasks as planets, reads the documents and comments on them. Reviews come back to your worktree as a new agent chat, and phases can be started from the galaxy.

The sync is **off by default**. While it is off, RPI Runner sends nothing, sets no timers and works as on every other page.

## Turn it on

| Where | What |
| --- | --- |
| Settings → Plugins → RPI Runner | **Sync to galaxy server**: on |
| Panel → Galaxy tab | **Server URL**, **API key**, then **Connect** |

The sync runs only when all three are present: the switch, the URL and a saved key. Connect checks that the URL starts with `http://` or `https://`, stores the key in the OS keychain (Orca's secret storage), writes the URL to the **Galaxy server URL** setting, and sends every task again. The tab then shows **Connected as &lt;you&gt;**, the name the key was created for.

**Sync this workspace** on the Galaxy tab keeps one workspace off the galaxy. See [The panel](/runner/panel.html#galaxy).

To switch off, turn off **Sync to galaxy server**. The sync stops at once.

## How it flows

```mermaid
sequenceDiagram
    participant R as RPI Runner
    participant G as Galaxy server
    participant B as Browser
    R->>G: GET /api/me (on Connect)
    loop every 15 s
      R->>G: PUT /api/tasks/:id (task state)
      R->>G: PUT /api/tasks/:id/docs/:name (if changed)
    end
    B->>G: POST comments, POST reviews (Send review)
    loop every 10 s
      R->>G: GET /api/starts
      R->>G: GET /api/inbox
    end
    R->>R: write reviews/<doc>-<id>.md, launch /rpi iterate ...
    R->>G: POST comments/delivered, later comments/resolved
    B->>G: POST /api/tasks/:id/starts {phase}
    R->>G: POST starts/:sid/started or refused
```

Every request carries `Authorization: Bearer <key>` and `X-Galaxy-Protocol: 1`. All endpoints are listed in [API](/reference/api.html).

## What is sent

| What | Rule |
| --- | --- |
| Worktrees | Local worktrees only, and never a project's main checkout. Worktrees on another host are skipped. |
| Tasks | Each task directory that has at least one document becomes one task, with its own id. |
| Documents | Top-level `.md` files of the task directory whose name matches `^[A-Za-z0-9._-]+\.md$`, up to **2 MiB** each. Larger files are skipped with a line in the Log. Files in `reviews/` and other subfolders are never sent. |
| EGM design | `docs/designs/<task>.md`, sent under its file name. |
| Changes only | A document is sent again only when its SHA-256 changed. |

With each task goes its state:

| Field | Value |
| --- | --- |
| project, worktree, branch, task directory | From Orca |
| workflow | The workflow the documents fit best; the panel's choice wins a tie |
| phase | The furthest done phase |
| ready | The furthest done phase needs your sign-off, its document is finished (agent done after the last edit, or 30 s unchanged), nothing has started since, and no review chat is revising it |
| working | An agent in the worktree is working, or a review chat was just launched |
| workingOn | The phase the agent works on: the reviewed document's phase, else the phase RPI Runner launched last |
| result | Once the PR phase has started: the pull request Orca linked to the worktree, else the one `gh pr view` finds (needs `gh` logged in), asked every 2 minutes until known. For an EGM task whose Implement or PR has started: its design doc on the galaxy. |

## When it is sent

| Trigger | What happens |
| --- | --- |
| Connect, or Orca starts with the sync on | Ask the server whose key it is, close tasks of worktrees Orca no longer lists, send everything, read the inbox |
| Every 15 s | Scan every worktree and send what changed |
| Every 10 s | Read waiting Start requests, then the review inbox |
| An agent starts or stops working | Send that worktree's `working` flag at once |
| An agent finishes | Send that worktree, settle its reviews |
| A worktree is created | Send it |
| A worktree is removed | Close its tasks on the galaxy |
| **Sync this workspace** off | Close its tasks on the galaxy; nothing more is sent |
| **Sync this workspace** on again | Send its tasks as new planets. Closed tasks stay closed, as an archive. |

Each request times out after 15 seconds. When the server refuses the key (401) or speaks another protocol (426), the sync stops for that round and the Galaxy tab shows the error. When the server refuses a task for good (closed elsewhere, or another owner's), RPI Runner stops sending that task.

## Reviews come back

When someone presses **Send review** on the galaxy ([Reader and reviews](/galaxy/reader-and-reviews.html)), the next inbox poll picks it up:

1. RPI Runner writes the comments to `<task dir>/reviews/<doc>-<review id>.md`: per comment its line, the quoted paragraph, the text and the author.
2. It waits until no agent in that worktree is working and no earlier review there is still with its agent. One review per worktree at a time.
3. It starts a new chat with:

   ```text
   /rpi iterate the <phase> <task dir>; apply the review in <review file>
   ```

   `<phase>` is the document's phase in short form (`research`, `PRD`, `outline` …), or `document` when the name fits no phase. The prompt always starts with `/rpi`, also when the agent setting is Codex.
4. It marks the comments **delivered** ("with agent" on the galaxy). The planet is not ready while the chat revises.
5. When the chat finishes: if the document changed, the new version is sent and the comments become **resolved**. If it did not change, they stay delivered.

## Start from the galaxy

A planet's **Start &lt;next phase&gt;** button ([Starting phases](/galaxy/starting-phases.html)) sends a Start request. On the next inbox poll, within about 10 seconds while Orca runs, RPI Runner starts the phase exactly as its own Start button would: same prompt, same chat settings, same check that no start is already under way.

It refuses, and the galaxy shows the reason, when:

| Reason | Message |
| --- | --- |
| The panel follows another task directory in that worktree | *RPI Runner follows &lt;dir&gt; in this worktree, not &lt;dir&gt;; pick it in the RPI Runner panel.* |
| Every phase has started | *Every phase of this task has already started.* |
| It is not the phase RPI Runner would start now | *&lt;Phase&gt; is not the next phase; RPI Runner offers &lt;Phase&gt;.* |
| The phase needs a task description | *&lt;Phase&gt; needs a task description; start it in the RPI Runner panel.* |
| A start is already running there | *A phase is already starting in this workspace.* |

The answer is kept until the server accepts it, so one request never starts a phase twice.

## Permissions

The sync needs the `secrets:own` capability for the API key, so Orca asks to approve the plugin again when it gains it, even while the sync stays off. All capabilities: [Settings and capabilities](/reference/settings.html).
