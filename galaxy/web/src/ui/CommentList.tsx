// The side panel while reading: every comment on the document with its state, newest first, and
// Send review, which hands the drafts to RPI Runner. Each comment quotes the block its line falls
// in; the server moves that line when the agent revises the document. A comment whose paragraph was
// deleted quotes the text it was written on, marked "removed"; one with no block and no stored quote
// reads "paragraph changed". A comment not yet sent can be edited or deleted until Send review is
// pressed; once sent it is the agent's to answer.
import { useState } from 'preact/hooks'
import type { CommentState, TaskView } from '@protocol'
import { deleteComment, editComment, sendReview } from '../api'
import { openPlanet, reader, readerBlocks, taskName } from '../state'
import { CommentBox } from './CommentBox'
import { blockAt } from '../markdown'
import { blockElement } from './Reader'

/** Chip class and words per state, as in the mockup. */
export const CHIP: Record<CommentState, [string, string]> = {
  draft: ['sent', 'sent · waiting for Send review'],
  sent: ['sent', 'sent'],
  delivered: ['agent', 'with agent'],
  resolved: ['resolved', 'resolved'],
}

/** When a comment was written: the time today, else the day and time, in the browser's locale. */
export function when(iso: string, now = new Date()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`
}

export function CommentList({ task, doc }: { task: TaskView; doc: string }) {
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const { text, comments } = reader.value
  const drafts = comments.filter((c) => c.state === 'draft')

  async function remove(commentId: string) {
    setError(null)
    try {
      await deleteComment(task.id, doc, commentId)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function send() {
    setSending(true)
    setError(null)
    try {
      await sendReview(task.id, doc)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <button type="button" class="back" onClick={() => openPlanet(task.id)}>
        ← {taskName(task)}
      </button>
      <h2>Review {doc}</h2>
      <div class="sub">
        Hover a paragraph and press + to comment. Comments are saved right away; Send review hands them to the agent.
      </div>
      {comments.length === 0 && <p class="hint">No comments yet.</p>}
      {[...comments].reverse().map((c) => {
        const block = blockAt(readerBlocks.value, c.paragraphLine)
        const [chip, words] = CHIP[c.state]
        return (
          <div
            key={c.id}
            class="cmt"
            data-comment={c.id}
            onClick={() => block && blockElement(block.line)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          >
            <div class="quote">
              line {c.paragraphLine} ·{' '}
              {c.removed && c.quote ? (
                <>
                  {c.quote} <span class="changed">removed</span>
                </>
              ) : block ? (
                block.text
              ) : text === null ? (
                '…'
              ) : (
                (c.quote ?? <span class="changed">paragraph changed</span>)
              )}
            </div>
            {editing === c.id ? (
              // Clicks in the box must not scroll the reader.
              <div onClick={(e) => e.stopPropagation()}>
                <CommentBox
                  initial={c.text}
                  saveLabel="Save"
                  onCancel={() => setEditing(null)}
                  onSave={async (value) => {
                    await editComment(task.id, doc, c.id, value)
                    setEditing(null)
                  }}
                />
              </div>
            ) : (
              <>
                <div class="by" data-author={c.author}>
                  <span class="who">{c.author}</span> · <time dateTime={c.createdAt}>{when(c.createdAt)}</time>
                </div>
                <div class="text">{c.text}</div>
                <span class={`chip ${chip}`}>{words}</span>
                {c.state === 'draft' && !sending && (
                  <span class="tools">
                    <button
                      type="button"
                      class="edit"
                      title="Edit this comment; it has not been sent yet"
                      onClick={(e) => {
                        e.stopPropagation()
                        setEditing(c.id)
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      class="del"
                      title="Delete this comment; it has not been sent yet"
                      onClick={(e) => {
                        e.stopPropagation()
                        void remove(c.id)
                      }}
                    >
                      Delete
                    </button>
                  </span>
                )}
              </>
            )}
          </div>
        )
      })}
      <button type="button" class="primary" disabled={!drafts.length || sending} onClick={() => void send()}>
        {sending ? 'Sending…' : `Send review (${drafts.length})`}
      </button>
      {error && <p class="hint error">{error}</p>}
      <p class="hint">
        RPI Runner picks the review up, writes it to a review file in worktree <b>{task.worktree}</b>, and asks the agent to run the
        RPI iterate step.
      </p>
    </>
  )
}
