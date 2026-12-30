// What the website reads, and the comments of the person signed in. Every route needs a website
// session (signed cookie); see routes-session.ts. Comments, reviews and markers are new objects,
// written once (putIfAbsent); nothing here overwrites or removes an object: deleting a draft adds a
// `.deleted` marker.
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { DOC_NAME_PATTERN, PHASE_ID_PATTERN, TASK_ID_PATTERN, type Comment, type Review, type StartView, type TaskView } from '@protocol'
import type { Deps } from './app'
import { readSession, sameOrigin, webAuth, type WebEnv } from './auth'
import {
  COMMENT_ID_PATTERN,
  commentKey,
  docKey,
  editKey,
  markerKey,
  reviewKey,
  startKey,
  type CommentRecord,
  type EditRecord,
  type ReviewRecord,
  type StartRecord,
} from './galaxy-index'

/** Longest comment accepted. */
export const MAX_COMMENT_CHARS = 10_000
/** Longest quote kept with a comment; a longer one is cut. */
export const MAX_QUOTE_CHARS = 2_000
const TEXT_ERROR = `text must be 1 to ${MAX_COMMENT_CHARS} characters`

/** The body's comment text, trimmed, or null when it is missing, empty or too long. */
function commentText(body: Record<string, unknown> | null): string | null {
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  return text && text.length <= MAX_COMMENT_CHARS ? text : null
}

export function webRoutes(deps: Deps): Hono<WebEnv> {
  const { store, index, events, presence, now, newId } = deps
  const r = new Hono<WebEnv>()
  // Per route, not r.use('*'): mounted under /api, a wildcard would answer every unknown /api path
  // with 401 instead of 404, and RPI Runner reads a 401 as a revoked key.
  const auth = webAuth(deps)
  const limit = bodyLimit({
    maxSize: 64 * 1024,
    onError: (c) => c.json({ error: 'body too large' }, 413),
  })
  /** `<taskId>/<doc>` while its Send review is being written: its drafts cannot change meanwhile. */
  const sending = new Set<string>()
  const sendKey = (taskId: string, doc: string) => `${taskId}/${doc}`
  /** Tasks whose Start request is being written. */
  const startWriting = new Set<string>()

  /** The open task the website may comment on, or the error response. */
  function commentable(c: Context, taskId: string): TaskView | Response {
    if (!TASK_ID_PATTERN.test(taskId)) return c.json({ error: 'bad task id' }, 400)
    const task = index.task(taskId)
    if (!task) return c.json({ error: 'unknown task' }, 404)
    if (task.closedAt) return c.json({ error: 'task is closed' }, 409)
    return task
  }

  r.get('/galaxy', auth, (c) => c.json(index.projects()))

  r.get('/tasks/:taskId/docs/:name', auth, async (c) => {
    const { taskId, name } = c.req.param()
    if (!TASK_ID_PATTERN.test(taskId) || !DOC_NAME_PATTERN.test(name)) {
      return c.json({ error: 'bad task id or document name' }, 400)
    }
    if (!index.task(taskId)) return c.json({ error: 'unknown task' }, 404)
    const text = await store.get(docKey(taskId, name))
    if (text === null) return c.json({ error: 'unknown document' }, 404)
    return c.body(text, 200, { 'Content-Type': 'text/markdown; charset=utf-8' })
  })

  /** Comment[] with state, oldest first; `?doc=` narrows to one document. */
  r.get('/tasks/:taskId/comments', auth, (c) => {
    const taskId = c.req.param('taskId')
    if (!TASK_ID_PATTERN.test(taskId)) return c.json({ error: 'bad task id' }, 400)
    if (!index.task(taskId)) return c.json({ error: 'unknown task' }, 404)
    const doc = c.req.query('doc')
    if (doc !== undefined && !DOC_NAME_PATTERN.test(doc)) return c.json({ error: 'bad document name' }, 400)
    return c.json(index.commentList(taskId, doc) satisfies Comment[])
  })

  /** A paragraph comment: saved at once, as a draft until Send review. */
  r.post('/tasks/:taskId/comments', auth, sameOrigin, limit, async (c) => {
    const task = commentable(c, c.req.param('taskId'))
    if (task instanceof Response) return task
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const doc = body?.doc
    const line = body?.paragraphLine
    const text = commentText(body)
    // The block's text as the lead saw it; anything but a string is no quote.
    const quote = typeof body?.quote === 'string' ? body.quote.slice(0, MAX_QUOTE_CHARS) : null
    // The person signed in; an `author` in the body is ignored.
    const author = c.get('person')
    if (typeof doc !== 'string' || !DOC_NAME_PATTERN.test(doc)) return c.json({ error: 'bad document name' }, 400)
    if (!task.docs.includes(doc)) return c.json({ error: 'unknown document' }, 404)
    if (typeof line !== 'number' || !Number.isInteger(line) || line < 1) {
      return c.json({ error: 'paragraphLine must be a line number from 1' }, 400)
    }
    if (!text) return c.json({ error: TEXT_ERROR }, 400)

    const at = now()
    const comment: CommentRecord = { id: newId(), doc, paragraphLine: line, text, author, createdAt: at.toISOString(), removed: false, quote }
    const key = commentKey(task.id, doc, at, comment.id)
    if (!(await store.putIfAbsent(key, JSON.stringify(comment, null, 2), 'application/json'))) {
      return c.json({ error: 'comment id already used; send it again' }, 409)
    }
    index.apply({ kind: 'comment', taskId: task.id, comment })
    events.publish({ type: 'comments.changed', taskId: task.id, doc })
    return c.json({ ...comment, state: 'draft' } satisfies Comment, 201)
  })

  /** Send review: every draft comment of the document goes to RPI Runner as one review. */
  r.post('/tasks/:taskId/reviews', auth, sameOrigin, limit, async (c) => {
    const task = commentable(c, c.req.param('taskId'))
    if (task instanceof Response) return task
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const doc = body?.doc
    if (typeof doc !== 'string' || !DOC_NAME_PATTERN.test(doc)) return c.json({ error: 'bad document name' }, 400)
    const busy = sendKey(task.id, doc)
    if (sending.has(busy)) return c.json({ error: 'a review of this document is being sent' }, 409)
    const drafts = index.drafts(task.id, doc)
    if (!drafts.length) return c.json({ error: 'no comments to send' }, 400)

    const at = now()
    const review: ReviewRecord = { id: newId(), doc, commentIds: drafts.map((d) => d.id), createdAt: at.toISOString() }
    const key = reviewKey(task.id, doc, at, review.id)
    // No edit or delete of these drafts until the review is in the index (see ownDraft).
    sending.add(busy)
    try {
      if (!(await store.putIfAbsent(key, JSON.stringify(review, null, 2), 'application/json'))) {
        return c.json({ error: 'review id already used; send it again' }, 409)
      }
      index.apply({ kind: 'review', taskId: task.id, review })
    } finally {
      sending.delete(busy)
    }
    events.publish({ type: 'comments.changed', taskId: task.id, doc })
    const comments = drafts.map((d) => ({ ...d, state: 'sent' as const }))
    return c.json({ id: review.id, taskId: task.id, doc, comments, createdAt: review.createdAt } satisfies Review, 201)
  })

  /** The task's draft named in the path, or the error response. Sent comments are the agent's to
   *  answer, so only drafts can be edited or deleted. */
  function ownDraft(c: Context, action: string): { task: TaskView; comment: Comment } | Response {
    const task = commentable(c, c.req.param('taskId')!)
    if (task instanceof Response) return task
    const commentId = c.req.param('commentId')!
    if (!COMMENT_ID_PATTERN.test(commentId)) return c.json({ error: 'bad comment id' }, 400)
    const comment = index.commentList(task.id).find((x) => x.id === commentId)
    if (!comment) return c.json({ error: 'unknown comment' }, 404)
    if (comment.state !== 'draft' || sending.has(sendKey(task.id, comment.doc))) {
      return c.json({ error: `only a comment not yet sent can be ${action}` }, 409)
    }
    return { task, comment }
  }

  /** New text for a draft: a new `<time>-edit-<eid>.json`; the comment keeps its id and line. */
  r.patch('/tasks/:taskId/comments/:commentId', auth, sameOrigin, limit, async (c) => {
    const found = ownDraft(c, 'edited')
    if (found instanceof Response) return found
    const { task, comment } = found
    const text = commentText((await c.req.json().catch(() => null)) as Record<string, unknown> | null)
    if (!text) return c.json({ error: TEXT_ERROR }, 400)
    // Sent meanwhile (the body was still arriving): the agent may already have the old text.
    if (sending.has(sendKey(task.id, comment.doc)) || !index.drafts(task.id, comment.doc).some((d) => d.id === comment.id)) {
      return c.json({ error: 'only a comment not yet sent can be edited' }, 409)
    }
    // In the index before the write, so a Send review arriving meanwhile sends the new text.
    index.apply({ kind: 'edit', taskId: task.id, commentId: comment.id, text })
    const at = now()
    const edit: EditRecord = { id: newId(), doc: comment.doc, commentId: comment.id, text, createdAt: at.toISOString() }
    if (!(await store.putIfAbsent(editKey(task.id, comment.doc, at, edit.id), JSON.stringify(edit, null, 2), 'application/json'))) {
      return c.json({ error: 'edit id already used; send it again' }, 409)
    }
    events.publish({ type: 'comments.changed', taskId: task.id, doc: comment.doc })
    return c.json({ ...comment, text } satisfies Comment, 200)
  })

  /** Takes back a draft before Send review: adds `<cid>.deleted`; the comment object stays in the
   *  archive. */
  r.delete('/tasks/:taskId/comments/:commentId', auth, sameOrigin, async (c) => {
    const found = ownDraft(c, 'deleted')
    if (found instanceof Response) return found
    const { task, comment } = found
    const commentId = comment.id
    // Hidden from the index before the write, so a Send review arriving meanwhile cannot take it.
    index.apply({ kind: 'marker', taskId: task.id, commentId, marker: 'deleted' })
    const at = JSON.stringify({ deletedAt: now().toISOString() })
    await store.putIfAbsent(markerKey(task.id, comment.doc, commentId, 'deleted'), at, 'application/json')
    events.publish({ type: 'comments.changed', taskId: task.id, doc: comment.doc })
    return c.body(null, 204)
  })

  /** Start <phase>: asks RPI Runner to start the task's next phase, as its Start button would. Only
   *  the task's owner may ask. One request waits at a time; RPI Runner answers started, or refused
   *  with the reason. */
  r.post('/tasks/:taskId/starts', auth, sameOrigin, limit, async (c) => {
    const task = commentable(c, c.req.param('taskId'))
    if (task instanceof Response) return task
    // The agent runs on the owner's machine: nobody else starts its work.
    if (task.owner !== c.get('person')) return c.json({ error: 'only the task owner can start its next phase' }, 403)
    const body = (await c.req.json().catch(() => null)) as { phase?: unknown } | null
    const phase = body?.phase
    if (typeof phase !== 'string' || !PHASE_ID_PATTERN.test(phase)) return c.json({ error: 'bad phase' }, 400)
    if (index.latestStart(task.id)?.state === 'waiting' || startWriting.has(task.id)) {
      return c.json({ error: 'a start is already waiting for RPI Runner' }, 409)
    }
    const at = now()
    const start: StartRecord = { id: newId(), phase, createdAt: at.toISOString() }
    // A second press while this one is written must not add a second request.
    startWriting.add(task.id)
    try {
      if (!(await store.putIfAbsent(startKey(task.id, at, start.id), JSON.stringify(start, null, 2), 'application/json'))) {
        return c.json({ error: 'start id already used; send it again' }, 409)
      }
      index.apply({ kind: 'start', taskId: task.id, start })
    } finally {
      startWriting.delete(task.id)
    }
    const view = index.latestStart(task.id)
    events.publish({ type: 'start.changed', taskId: task.id, start: view })
    return c.json(view satisfies StartView | null, 201)
  })

  // The session is checked again while the stream is open, so revoking a key reaches an idle page.
  r.get('/events', auth, (c) =>
    events.stream(c, {
      checkMs: deps.session.checkMs,
      stillValid: async () => (await readSession(c, deps)) !== null,
      // Each open stream shows its person as connected, to everyone else's header.
      onOpen: () => presence.open(c.get('person')),
      onClose: () => presence.close(c.get('person')),
    }),
  )

  return r
}
