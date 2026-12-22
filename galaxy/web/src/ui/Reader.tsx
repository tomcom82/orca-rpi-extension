// The document reader over the galaxy: the rendered Markdown, one block per paragraph, heading or
// list item. Hovering a block shows `+`; a comment is saved at once against the block's first line.
// Blocks with open comments carry a yellow marker and their count; blocks whose comments are all
// resolved carry the same marker in the resolved chip's green.
import { useState } from 'preact/hooks'
import { postComment } from '../api'
import { back, reader, readerBlocks, taskName, tasks } from '../state'
import { CommentBox } from './CommentBox'
import { Mermaid } from './Mermaid'

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

/** The block element of a comment's line, to scroll to. */
export function blockElement(line: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#reader [data-blk="${line}"]`)
}

export function Reader({ taskId, doc }: { taskId: string; doc: string }) {
  const [editing, setEditing] = useState<number | null>(null)
  const task = tasks.value.get(taskId)
  const { text, comments, error } = reader.value
  const list = readerBlocks.value

  const open = new Map<number, number>()
  const resolved = new Map<number, number>()
  for (const c of comments) {
    const counts = c.state === 'resolved' ? resolved : open
    counts.set(c.paragraphLine, (counts.get(c.paragraphLine) ?? 0) + 1)
  }

  return (
    <div id="reader">
      <div class="doc">
        <div class="bar">
          <span class="hint">
            {task ? `${taskName(task)} / ${doc} · synced from worktree ${task.worktree}` : doc}
          </span>
          <button type="button" class="close" title="Close (Esc)" onClick={back}>
            ✕ Close
          </button>
        </div>
        {text !== null && !error && <p class="hint">Hover a paragraph, heading or diagram and press + to comment.</p>}
        {error && <p class="hint error">{error}</p>}
        {text === null && !error && <p class="hint">Loading {doc}…</p>}
        {list.map((b) => {
          // Open comments win: the block stays yellow until all of them are resolved, then turns green.
          const n = open.get(b.line) || resolved.get(b.line) || 0
          const mark = open.has(b.line) ? ' has' : resolved.has(b.line) ? ' resolved' : ''
          const kind = HEADINGS.has(b.tag) ? 'heading' : b.mermaid !== undefined ? 'diagram' : 'paragraph'
          return (
            <div key={b.line} class={`blk${mark}`} data-blk={b.line}>
              <button
                type="button"
                class="add"
                title={`Comment on this ${kind} (line ${b.line})`}
                aria-label={`Comment on this ${kind} (line ${b.line})`}
                onClick={() => setEditing(b.line)}
              >
                +
              </button>
              {b.mermaid !== undefined ? (
                <div class="md">
                  <Mermaid source={b.mermaid} />
                </div>
              ) : (
                <div class="md" dangerouslySetInnerHTML={{ __html: b.html }} />
              )}
              {n > 0 && <span class="count">{n}</span>}
              {editing === b.line && (
                <CommentBox
                  onCancel={() => setEditing(null)}
                  onSave={async (value) => {
                    await postComment(taskId, doc, b.line, value)
                    setEditing(null)
                  }}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
