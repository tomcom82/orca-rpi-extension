# Planets

A planet is one task: a task directory in one worktree. Its star is the worktree's Orca project.

## What becomes a planet

RPI Runner sends a task when all of these hold ([Galaxy sync](/runner/galaxy-sync.html)):

- **Sync to galaxy server** is on, a server URL is set and an API key is saved.
- The worktree is local (not on a remote Orca host) and is not the project's main checkout.
- **Sync this workspace** is on in the panel's Galaxy tab (it is on by default).
- The task directory holds at least one document the galaxy can take: a top-level `.md` file named with letters, digits, `.`, `_` and `-` only, up to 2 MiB. See [File names](/reference/file-names.html).

The planet belongs to the person whose key synced it. Their name shows on the planet's label, in the side panel and in the **Everyone** menu.

## Colours and states

One state wins, in this order:

| State | Colour | Means |
| --- | --- | --- |
| **agent working** | Blue, with a moon racing round the planet | An agent in the worktree is working right now. The document may be changing. |
| **ready for review** | Yellow, pulsing ring | The furthest done phase needs a sign-off and its document is finished. |
| **done** | Green | The task has a result: a pull request, or (EGM) the design doc on the galaxy. |
| **in progress** | Grey-blue | None of the above. |

"Finished" means the agent reported done after the last change to the document, or the document has not changed for 30 seconds. A phase that auto-advances is never "ready", because it needs no sign-off. A task stops being ready when the next phase starts, or while a review of it is with the agent.

## Orbits

Planets circle their star on three orbits by age, counted from the first time the task reached the galaxy:

| Orbit | Age |
| --- | --- |
| Inner | 7 days or less (this week) |
| Middle | 8 to 14 days (last week) |
| Outer | Older |

## The planet view

Click a planet to open it. The galaxy blurs and the task's workflow shows as a pie, one slice per phase:

| Slice | Means |
| --- | --- |
| Filled in the star's colour, "written" | The phase is done or has a document. |
| Yellow, "ready for review" | The phase waiting for your sign-off. |
| Blue, "agent working" | The phase an agent is working on now. |
| Empty, "—" | Not reached yet. |

Click a written slice to open its newest document in the [reader](/galaxy/reader-and-reviews.html). The middle shows how many phases are written, or the result link once there is one.

The side panel lists every phase with its documents (or "done" / "not yet" for a phase without one), then **Other documents**: files that belong to no phase, such as the request. Click a document to open it. Below the list:

- **Result:** the pull request or design doc, when there is one.
- **Review &lt;document&gt;**: opens the document that is ready for review.
- **▶ Start &lt;next phase&gt;**: see [Starting phases](/galaxy/starting-phases.html).

## Result links

RPI Runner sets the result once the Pull request phase has started and it can find the PR: first the PR linked to the worktree in Orca, then `gh pr view` in the worktree. For EGM, once Implement or Pull request has started, the result is the design doc on the galaxy until a PR is found.

## Closing

A task closes when its worktree is removed in Orca, or when **Sync this workspace** is switched off. Its planet spirals into its star. When a project's last open task closes, the star goes supernova and leaves a fading nebula.

A closed task stays in storage as an archive, but the galaxy no longer shows it and the server refuses further writes to it. Switching **Sync this workspace** back on sends the task again as a new planet, on the inner orbit and without its old comments. See [Storage](/hosting/storage.html).

Switching off **Sync to galaxy server** in the settings does not close anything: RPI Runner just stops sending, and the planets stay as they were.
