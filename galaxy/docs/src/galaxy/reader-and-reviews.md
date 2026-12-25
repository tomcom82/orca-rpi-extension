# Reader and reviews

The reader shows a task document rendered, lets you comment on any block, and sends your comments to the agent in that worktree as one review. The agent revises the document, and the comments come back resolved.

## Open a document

From a [planet](/galaxy/planets.html):

- click a written slice of the phase pie (opens that phase's newest document),
- click a document in the side panel, or
- press **Review &lt;document&gt;** when a phase is ready for review.

## The reader

| Part | What it does |
| --- | --- |
| Document | Markdown, rendered. Mermaid diagrams are drawn. Raw HTML is not rendered, and links open in a new tab. |
| **Contents** | The document's headings (levels 1 to 3), shown when it has at least two. The section in view is highlighted. A number beside a heading counts its open comments. Click a heading to scroll there. |
| Grips | Drag the right edge of the contents or the document to widen it. Double-click a grip to reset it. Widths are kept in this browser. |
| **✕ Close** | Back to the planet. Esc does the same. |

The document reloads by itself when RPI Runner sends a new version.

## Comment

1. Hover a paragraph, heading, list item or diagram, and press **+**.
2. Type the comment and press **Comment**, or **⌘+Enter** / **Ctrl+Enter**. **Esc** cancels.

A comment is saved at once, as a draft, against the block's first line. It can be up to 10,000 characters. Your name (the key you signed in with) and the time are stored with it.

Blocks with open comments carry a yellow marker with their count. Once all of a block's comments are resolved, the marker turns green.

## Comment states

The side panel lists the document's comments, newest first.

| State | Label | Means |
| --- | --- | --- |
| draft | sent · waiting for Send review | Saved, not yet sent. You can still **Edit** or **Delete** it. |
| sent | sent | Part of a sent review, waiting for RPI Runner. |
| delivered | with agent | RPI Runner handed it to an agent chat. |
| resolved | resolved | The agent changed the document and the new version is synced. |

Click a comment to scroll to its block. If the agent rewrote that part, the comment shows "paragraph changed".

Only drafts can be edited or deleted. A deleted draft disappears from the list but stays in storage as an archive.

## Send review

Press **Send review (n)** to send every draft of this document as one review. Anyone who is signed in can comment on and review any task, not only their own.

Then, in the task owner's Orca:

```mermaid
sequenceDiagram
    participant B as Browser
    participant G as Galaxy server
    participant R as RPI Runner (owner's Orca)
    participant A as Agent chat
    B->>G: Send review
    R->>G: poll the inbox (every 10 s)
    R->>R: write the review file in the task directory
    Note over R: waits until no agent in the worktree is working
    R->>A: start an iterate chat with the review file
    R->>G: comments delivered (planet turns blue)
    A->>A: revise the document
    R->>G: new document version, comments resolved
```

- The review file is `<taskDir>/reviews/<doc>-<reviewId>.md`. It quotes each commented block with its line number, followed by the comment, author and time.
- The chat's prompt is `/rpi iterate the <phase> <taskDir>; apply the review in <file>`. `<phase>` is the document's phase short name, such as `PRD` or `outline`, or `document` for a file that belongs to no phase.
- The prompt always starts with `/rpi`, also when RPI Runner's agent is Codex.
- RPI Runner waits while another agent in the worktree is working, or while an earlier review chat there has not finished, and tries again on the next poll.
- When the agent finishes, RPI Runner compares the document with the version before the review. If it changed, the new version is sent and the comments become **resolved**. If it did not change, they stay **with agent**.
- The task is not shown as ready while its review is with the agent.

The galaxy shows a toast at each step: review sent, picked up by RPI Runner, and resolved.

::: tip Nothing happens after Send review?
Reviews are delivered only by the task owner's RPI Runner, with Orca running and sync on. A review sent while Orca is closed is picked up the next time it starts.
:::
