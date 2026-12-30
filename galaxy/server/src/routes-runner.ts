// What RPI Runner calls, with its API key: task state, documents, close, the review inbox, and the
// website's Start requests with RPI Runner's answers.
// A key writes only its owner's open tasks; a closed task takes no more writes; nothing is deleted.
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { DOC_NAME_PATTERN, RESULT_URL_PATTERN, TASK_ID_PATTERN, type TaskState, type TaskView } from '@protocol'
import type { Deps } from './app'
import { runnerAuth, type RunnerEnv } from './auth'
import {
  anchorKey,
  COMMENT_ID_PATTERN,
  docKey,
  markerKey,
  startAnswerKey,
  taskKey,
  type AnchorRecord,
  type Marker,
  type StartAnswer,
} from './galaxy-index'
import { lineMap } from './line-map'
import { repoName } from './repo-name'

/** Largest document or task body accepted. */
export const MAX_BODY_BYTES = 2 * 1024 * 1024

export function runnerRoutes({ store, index, events, presence, now, newId }: Deps): Hono<RunnerEnv> {
  const r = new Hono<RunnerEnv>()
  /** The last upload of each `<taskId>/<doc>`: uploads of one document run one at a time, so each
   *  diffs against the version the one before it stored. */
  const uploads = new Map<string, Promise<unknown>>()
  function oneAtATime<T>(key: string, run: () => Promise<T>): Promise<T> {
    const result = (uploads.get(key) ?? Promise.resolve()).then(run)
    const settled = result.catch(() => undefined)
    uploads.set(key, settled)
    void settled.then(() => {
      if (uploads.get(key) === settled) uploads.delete(key)
    })
    return result
  }
  // Per route, not r.use('*'): mounted under /api, a wildcard would also guard the website's routes.
  // The website guards its routes the same way (webAuth, in routes-web.ts).
  // Every accepted call marks its owner's RPI Runner as syncing.
  const auth = runnerAuth(store, index, (owner) => presence.seen(owner))
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: `body over ${MAX_BODY_BYTES} bytes` }, 413),
  })

  /** The task the key may write, or the error response. */
  function writable(c: Context<RunnerEnv>, taskId: string): TaskView | undefined | Response {
    if (!TASK_ID_PATTERN.test(taskId)) return c.json({ error: 'bad task id' }, 400)
    const task = index.task(taskId)
    if (task?.closedAt) return c.json({ error: 'task is closed' }, 409)
    if (task && task.owner !== c.get('owner')) return c.json({ error: 'task belongs to another owner' }, 403)
    return task
  }

  r.put('/tasks/:taskId', auth, limit, async (c) => {
    const taskId = c.req.param('taskId')
    const task = writable(c, taskId)
    if (task instanceof Response) return task
    const state = parseTaskState(await c.req.json().catch(() => null))
    if (!state) return c.json({ error: 'body is not a TaskState' }, 400)
    const next: TaskView = {
      ...state,
      id: taskId,
      owner: c.get('owner'),
      createdAt: task?.createdAt ?? now().toISOString(),
      closedAt: null,
    }
    await store.put(taskKey(taskId), JSON.stringify(next, null, 2), 'application/json')
    index.apply({ kind: 'task', task: next })
    events.publish({ type: 'task.updated', task: index.served(next) })
    return c.json(next, task ? 200 : 201)
  })

  r.put('/tasks/:taskId/docs/:name', auth, limit, async (c) => {
    const { taskId, name } = c.req.param()
    if (!DOC_NAME_PATTERN.test(name)) return c.json({ error: 'bad document name' }, 400)
    const task = writable(c, taskId)
    if (task instanceof Response) return task
    if (!task) return c.json({ error: 'unknown task: PUT the task first' }, 404)
    const text = await c.req.text()
    // The document first, then the anchor: if this fails halfway, a retry diffs the new text against
    // itself and moves nothing a second time.
    const anchored = await oneAtATime(`${taskId}/${name}`, async () => {
      const key = docKey(taskId, name)
      const old = await store.get(key)
      await store.put(key, text, 'text/markdown; charset=utf-8')
      if (old === null || old === text) return true
      const map = lineMap(old, text)
      const lines: AnchorRecord['lines'] = {}
      for (const comment of index.commentList(taskId, name)) {
        const target = map(comment.paragraphLine)
        const removed = target.removed || comment.removed
        if (target.line !== comment.paragraphLine || removed !== comment.removed) lines[comment.id] = { line: target.line, removed }
      }
      if (!Object.keys(lines).length) return true
      const at = now()
      const anchor: AnchorRecord = { id: newId(), doc: name, lines, createdAt: at.toISOString() }
      if (!(await store.putIfAbsent(anchorKey(taskId, name, at, anchor.id), JSON.stringify(anchor, null, 2), 'application/json'))) {
        return false
      }
      index.apply({ kind: 'anchor', taskId, lines })
      events.publish({ type: 'comments.changed', taskId, doc: name })
      return true
    })
    if (!anchored) return c.json({ error: 'anchor id already used; send it again' }, 409)
    return c.body(null, 204)
  })

  r.post('/tasks/:taskId/close', auth, async (c) => {
    const taskId = c.req.param('taskId')
    if (!TASK_ID_PATTERN.test(taskId)) return c.json({ error: 'bad task id' }, 400)
    const task = index.task(taskId)
    if (!task) return c.json({ error: 'unknown task' }, 404)
    if (task.owner !== c.get('owner')) return c.json({ error: 'task belongs to another owner' }, 403)
    if (task.closedAt) return c.json(task, 200) // closing twice changes nothing
    const closed: TaskView = { ...task, closedAt: now().toISOString() }
    await store.put(taskKey(taskId), JSON.stringify(closed, null, 2), 'application/json')
    index.apply({ kind: 'task', task: closed })
    events.publish({ type: 'task.closed', taskId, project: closed.project, closedAt: closed.closedAt! })
    return c.json(closed, 200)
  })

  /** Whom the key belongs to; RPI Runner's Galaxy tab shows "Connected as <owner>". */
  r.get('/me', auth, (c) => c.json({ owner: c.get('owner') }))

  /** Sent reviews of the key owner's open tasks that RPI Runner has not delivered yet. */
  r.get('/inbox', auth, (c) => c.json(index.inbox(c.get('owner'))))

  /** Adds `<cid>.delivered` or `<cid>.resolved` beside each comment; markers are never removed. */
  const mark = (marker: Exclude<Marker, 'deleted'>) =>
    r.post(`/tasks/:taskId/comments/${marker}`, auth, limit, async (c) => {
      const taskId = c.req.param('taskId')
      const task = writable(c, taskId)
      if (task instanceof Response) return task
      if (!task) return c.json({ error: 'unknown task' }, 404)
      const body = (await c.req.json().catch(() => null)) as { ids?: unknown } | null
      const ids = body?.ids
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && COMMENT_ID_PATTERN.test(id))) {
        return c.json({ error: 'body must be { ids: string[] }' }, 400)
      }
      const comments = (ids as string[]).map((id) => index.comment(taskId, id))
      const unknown = (ids as string[]).filter((_, i) => !comments[i])
      if (unknown.length) return c.json({ error: `unknown comments: ${unknown.join(', ')}` }, 404)
      const docs = new Set<string>()
      for (const comment of comments) {
        const { id, doc } = comment!
        const at = JSON.stringify({ [`${marker}At`]: now().toISOString() })
        // false: marked before, which changes nothing.
        if (await store.putIfAbsent(markerKey(taskId, doc, id, marker), at, 'application/json')) docs.add(doc)
        index.apply({ kind: 'marker', taskId, commentId: id, marker })
      }
      for (const doc of docs) events.publish({ type: 'comments.changed', taskId, doc })
      return c.json({ ids }, 200)
    })
  mark('delivered')
  mark('resolved')

  /** Start requests of the key owner's open tasks that RPI Runner has not answered yet. */
  r.get('/starts', auth, (c) => c.json(index.waitingStarts(c.get('owner'))))

  /** RPI Runner's answer to a Start request: `<sid>.started`, or `<sid>.refused` with the reason.
   *  The first answer stands; a second changes nothing. */
  const answer = (state: StartAnswer['state']) =>
    r.post(`/tasks/:taskId/starts/:startId/${state}`, auth, limit, async (c) => {
      const { taskId, startId } = c.req.param()
      const task = writable(c, taskId)
      if (task instanceof Response) return task
      if (!task) return c.json({ error: 'unknown task' }, 404)
      if (!COMMENT_ID_PATTERN.test(startId) || !index.start(taskId, startId)) return c.json({ error: 'unknown start request' }, 404)
      const body = (await c.req.json().catch(() => ({}))) as { reason?: unknown }
      const reason = state === 'refused' && typeof body.reason === 'string' ? body.reason.slice(0, 500) : null
      const at = JSON.stringify({ [`${state}At`]: now().toISOString(), ...(reason ? { reason } : {}) })
      if (await store.putIfAbsent(startAnswerKey(taskId, startId, state), at, 'application/json')) {
        index.apply({ kind: 'startAnswer', taskId, startId, answer: { state, reason } })
        events.publish({ type: 'start.changed', taskId, start: index.latestStart(taskId) })
      }
      return c.json(index.start(taskId, startId), 200)
    })
  answer('started')
  answer('refused')

  return r
}

/** The body's TaskState fields, or null when one is missing or of the wrong type. Extra fields
 *  (owner, createdAt, closedAt…) are dropped: the server stamps those. */
export function parseTaskState(body: unknown): TaskState | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const str = (v: unknown): v is string => typeof v === 'string'
  const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string'
  const result = b.result
  const resultOk =
    result === null ||
    (typeof result === 'object' &&
      result !== null &&
      ((result as { kind?: unknown }).kind === 'pr' || (result as { kind?: unknown }).kind === 'doc') &&
      str((result as { url?: unknown }).url) &&
      RESULT_URL_PATTERN.test((result as { url: string }).url))
  if (
    !str(b.project) || !str(b.worktree) || !strOrNull(b.branch) || !str(b.taskDir) || !str(b.workflow) ||
    !strOrNull(b.phase) || typeof b.ready !== 'boolean' || !resultOk ||
    (b.working !== undefined && typeof b.working !== 'boolean') ||
    (b.workingOn !== undefined && !strOrNull(b.workingOn)) ||
    (b.remote !== undefined && !strOrNull(b.remote)) ||
    !Array.isArray(b.docs) || !b.docs.every(str)
  ) {
    return null
  }
  const r = result as TaskState['result']
  return {
    // The star is the repository when the remote names one; the URL itself is never stored.
    project: repoName(b.remote) ?? b.project,
    worktree: b.worktree,
    branch: b.branch,
    taskDir: b.taskDir,
    workflow: b.workflow,
    phase: b.phase,
    ready: b.ready,
    working: b.working === true,
    workingOn: b.working === true && typeof b.workingOn === 'string' ? b.workingOn : null,
    result: r ? { kind: r.kind, url: r.url } : null,
    docs: [...b.docs],
  }
}
