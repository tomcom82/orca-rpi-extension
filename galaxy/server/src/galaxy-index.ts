// The server's in-memory read model. S3 is the source of truth: load() rebuilds the index from the
// store, and the server, the only writer of tasks, keeps it current by applying each write.
import { createHash } from 'node:crypto'
import type { Comment, CommentState, Project, Review, StartRequest, StartView, TaskView } from '@protocol'
import type { BlobStore } from './store'

/** keys/<keyId>.json. Only the SHA-256 of the key is stored. */
export type KeyRecord = { keyId: string; name: string; sha256: string; createdAt: string }

export type KeyView = KeyRecord & { revoked: boolean }

/** tasks/<id>/comments/<doc>/<time>-<cid>.json: a paragraph comment, never changed. */
export type CommentRecord = Omit<Comment, 'state'>

/** tasks/<id>/comments/<doc>/<time>-review-<rid>.json: the lead pressed Send review. */
export type ReviewRecord = { id: string; doc: string; commentIds: string[]; createdAt: string }

/** tasks/<id>/comments/<doc>/<time>-edit-<eid>.json: new text for a draft; the newest edit wins. */
export type EditRecord = { id: string; doc: string; commentId: string; text: string; createdAt: string }

/** tasks/<id>/comments/<doc>/<time>-anchor-<aid>.json: the new line of each comment that moved when
 *  the document was uploaded again; the newest wins. */
export type AnchorRecord = { id: string; doc: string; lines: Record<string, { line: number; removed: boolean }>; createdAt: string }

/** tasks/<id>/starts/<time>-<sid>.json: the lead pressed Start <phase> on the website. */
export type StartRecord = { id: string; phase: string; createdAt: string }
/** RPI Runner's answer, `<sid>.started` or `<sid>.refused` beside it; refused carries the reason. */
export type StartAnswer = { state: 'started' | 'refused'; reason: string | null }

/** Comment ids, as the server makes them. */
export const COMMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** Markers added beside a comment: `<cid>.delivered`, `<cid>.resolved` from RPI Runner, and
 *  `<cid>.deleted` from the website for a draft the lead took back before Send review. */
export type Marker = 'delivered' | 'resolved' | 'deleted'
const MARKER_NAME = /^([^/]+)\.(delivered|resolved|deleted)$/

/** A write the index must reflect. */
export type IndexWrite =
  | { kind: 'task'; task: TaskView }
  | { kind: 'key'; key: KeyRecord }
  | { kind: 'revoke'; keyId: string }
  | { kind: 'comment'; taskId: string; comment: CommentRecord }
  | { kind: 'review'; taskId: string; review: ReviewRecord }
  | { kind: 'edit'; taskId: string; commentId: string; text: string }
  | { kind: 'anchor'; taskId: string; lines: AnchorRecord['lines'] }
  | { kind: 'marker'; taskId: string; commentId: string; marker: Marker }
  | { kind: 'start'; taskId: string; start: StartRecord }
  | { kind: 'startAnswer'; taskId: string; startId: string; answer: StartAnswer }

export const taskKey = (taskId: string) => `tasks/${taskId}/task.json`
export const docKey = (taskId: string, name: string) => `tasks/${taskId}/docs/${name}`
/** Comments of one document live under its name without `.md`: comments/04-prd-x/. */
export const commentDir = (taskId: string, doc: string) => `tasks/${taskId}/comments/${doc.replace(/\.md$/, '')}`
/** A sortable time for key names: 2026-12-21T10-00-00-000Z. */
export const keyTime = (at: Date) => at.toISOString().replace(/[:.]/g, '-')
export const commentKey = (taskId: string, doc: string, at: Date, id: string) =>
  `${commentDir(taskId, doc)}/${keyTime(at)}-${id}.json`
export const reviewKey = (taskId: string, doc: string, at: Date, id: string) =>
  `${commentDir(taskId, doc)}/${keyTime(at)}-review-${id}.json`
export const editKey = (taskId: string, doc: string, at: Date, id: string) =>
  `${commentDir(taskId, doc)}/${keyTime(at)}-edit-${id}.json`
export const anchorKey = (taskId: string, doc: string, at: Date, id: string) =>
  `${commentDir(taskId, doc)}/${keyTime(at)}-anchor-${id}.json`
export const markerKey =(taskId: string, doc: string, commentId: string, marker: Marker) =>
  `${commentDir(taskId, doc)}/${commentId}.${marker}`
export const startKey = (taskId: string, at: Date, id: string) => `tasks/${taskId}/starts/${keyTime(at)}-${id}.json`
export const startAnswerKey = (taskId: string, id: string, state: StartAnswer['state']) => `tasks/${taskId}/starts/${id}.${state}`

/** Comments, reviews and markers of one task. */
type TaskComments = {
  comments: Map<string, CommentRecord>
  reviews: ReviewRecord[]
  delivered: Set<string>
  resolved: Set<string>
  deleted: Set<string>
}
export const keyRecordKey = (keyId: string) => `keys/${keyId}.json`
export const keyRevokedKey = (keyId: string) => `keys/${keyId}.revoked`

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export class GalaxyIndex {
  private readonly tasks = new Map<string, TaskView>()
  private readonly keys = new Map<string, KeyRecord>()
  private readonly revoked = new Set<string>()
  private readonly comments = new Map<string, TaskComments>()
  /** Start requests per task, oldest first, and RPI Runner's answers by request id. */
  private readonly starts = new Map<string, StartRecord[]>()
  private readonly answers = new Map<string, StartAnswer>()

  static async load(store: BlobStore): Promise<GalaxyIndex> {
    const index = new GalaxyIndex()
    const commentKeys: { taskId: string; name: string; key: string }[] = []
    const startKeys: { taskId: string; name: string; key: string }[] = []
    for await (const key of store.list('tasks/')) {
      const start = /^tasks\/([^/]+)\/starts\/([^/]+)$/.exec(key)
      if (start) {
        startKeys.push({ taskId: start[1]!, name: start[2]!, key })
        continue
      }
      const comment = /^tasks\/([^/]+)\/comments\/[^/]+\/([^/]+)$/.exec(key)
      if (comment) {
        commentKeys.push({ taskId: comment[1]!, name: comment[2]!, key })
        continue
      }
      const match = /^tasks\/([^/]+)\/task\.json$/.exec(key)
      if (!match) continue
      const task = parse<TaskView>(await store.get(key))
      if (task) index.tasks.set(match[1]!, { ...task, id: match[1]!, closedAt: task.closedAt ?? null })
    }
    // Comments of open tasks only: a closed task's comments stay in the archive, never delivered.
    // Keys come in order, so comments, reviews, edits and anchors are oldest first. Edits and anchors
    // wait until every comment is in, then replay in key order: within one millisecond
    // `<time>-edit-…` and `<time>-anchor-…` sort before `<time>-<cid>.json`.
    const later: IndexWrite[] = []
    for (const { taskId, name, key } of commentKeys) {
      const task = index.tasks.get(taskId)
      if (!task || task.closedAt) continue
      const marker = MARKER_NAME.exec(name)
      if (marker) {
        index.apply({ kind: 'marker', taskId, commentId: marker[1]!, marker: marker[2] as Marker })
        continue
      }
      if (!name.endsWith('.json')) continue
      const body = parse<CommentRecord & ReviewRecord & EditRecord & AnchorRecord>(await store.get(key))
      if (!body?.id || !body.doc) continue
      if (body.lines && typeof body.lines === 'object' && !Array.isArray(body.lines)) {
        later.push({ kind: 'anchor', taskId, lines: body.lines })
      } else if (typeof body.commentId === 'string' && typeof body.text === 'string') {
        later.push({ kind: 'edit', taskId, commentId: body.commentId, text: body.text })
      } else if (Array.isArray(body.commentIds)) {
        index.apply({ kind: 'review', taskId, review: { id: body.id, doc: body.doc, commentIds: body.commentIds, createdAt: body.createdAt } })
      } else if (typeof body.paragraphLine === 'number' && typeof body.text === 'string') {
        const { id, doc, paragraphLine, text, author, createdAt } = body
        // Comments written before anchoring have no `removed`, and those before quotes no `quote`.
        const removed = body.removed === true
        const quote = typeof body.quote === 'string' ? body.quote : null
        index.apply({ kind: 'comment', taskId, comment: { id, doc, paragraphLine, text, author, createdAt, removed, quote } })
      }
    }
    for (const write of later) index.apply(write)
    for (const { taskId, name, key } of startKeys) {
      const task = index.tasks.get(taskId)
      if (!task || task.closedAt) continue
      const answer = /^([^/]+)\.(started|refused)$/.exec(name)
      if (answer) {
        const body = parse<{ reason?: unknown }>(await store.get(key))
        const reason = typeof body?.reason === 'string' ? body.reason : null
        index.apply({ kind: 'startAnswer', taskId, startId: answer[1]!, answer: { state: answer[2] as StartAnswer['state'], reason } })
        continue
      }
      const body = parse<StartRecord>(await store.get(key))
      if (body?.id && typeof body.phase === 'string') {
        index.apply({ kind: 'start', taskId, start: { id: body.id, phase: body.phase, createdAt: body.createdAt } })
      }
    }
    await index.reloadKeys(store)
    return index
  }

  /** Re-reads keys/ so keys created or revoked by `galaxy keys` reach a running server. */
  async reloadKeys(store: BlobStore): Promise<void> {
    const keys = new Map<string, KeyRecord>()
    const revoked = new Set<string>()
    for await (const key of store.list('keys/')) {
      const record = /^keys\/([^/]+)\.json$/.exec(key)
      const marker = /^keys\/([^/]+)\.revoked$/.exec(key)
      if (marker) revoked.add(marker[1]!)
      else if (record) {
        const value = parse<KeyRecord>(await store.get(key))
        if (value?.sha256 && value.name) keys.set(record[1]!, { ...value, keyId: record[1]! })
      }
    }
    this.keys.clear()
    for (const [id, record] of keys) this.keys.set(id, record)
    this.revoked.clear()
    for (const id of revoked) this.revoked.add(id)
  }

  apply(write: IndexWrite): void {
    switch (write.kind) {
      case 'task':
        this.tasks.set(write.task.id, write.task)
        return
      case 'key':
        this.keys.set(write.key.keyId, write.key)
        return
      case 'revoke':
        this.revoked.add(write.keyId)
        return
      case 'comment':
        this.commentsOf(write.taskId).comments.set(write.comment.id, write.comment)
        return
      case 'review':
        this.commentsOf(write.taskId).reviews.push(write.review)
        return
      case 'edit': {
        const comments = this.commentsOf(write.taskId).comments
        const comment = comments.get(write.commentId)
        if (comment) comments.set(write.commentId, { ...comment, text: write.text })
        return
      }
      case 'anchor': {
        const comments = this.commentsOf(write.taskId).comments
        for (const [commentId, { line, removed }] of Object.entries(write.lines)) {
          const comment = comments.get(commentId)
          if (comment && typeof line === 'number') comments.set(commentId, { ...comment, paragraphLine: line, removed: removed === true })
        }
        return
      }
      case 'marker':
        this.commentsOf(write.taskId)[write.marker].add(write.commentId)
        return
      case 'start':
        this.starts.set(write.taskId, [...(this.starts.get(write.taskId) ?? []), write.start])
        return
      case 'startAnswer':
        // The first answer stands: a request is started or refused once.
        if (!this.answers.has(write.startId)) this.answers.set(write.startId, write.answer)
        return
    }
  }

  private commentsOf(taskId: string): TaskComments {
    let entry = this.comments.get(taskId)
    if (!entry) {
      entry = { comments: new Map(), reviews: [], delivered: new Set(), resolved: new Set(), deleted: new Set() }
      this.comments.set(taskId, entry)
    }
    return entry
  }

  /** A comment of the task, without its state. */
  comment(taskId: string, commentId: string): CommentRecord | undefined {
    return this.comments.get(taskId)?.comments.get(commentId)
  }

  /** The task's comments, oldest first, optionally of one document, with their state from the
   *  markers: resolved > delivered > sent (in a review) > draft. Deleted drafts are left out. */
  commentList(taskId: string, doc?: string): Comment[] {
    const entry = this.comments.get(taskId)
    if (!entry) return []
    const sent = new Set(entry.reviews.flatMap((r) => r.commentIds))
    const state = (id: string): CommentState =>
      entry.resolved.has(id) ? 'resolved' : entry.delivered.has(id) ? 'delivered' : sent.has(id) ? 'sent' : 'draft'
    return [...entry.comments.values()]
      .filter((c) => (doc === undefined || c.doc === doc) && !entry.deleted.has(c.id))
      .map((c) => ({ ...c, state: state(c.id) }))
  }

  /** Comments of the document no review holds yet: what Send review sends. */
  drafts(taskId: string, doc: string): Comment[] {
    return this.commentList(taskId, doc).filter((c) => c.state === 'draft')
  }

  /** Sent reviews of the owner's open tasks with a comment not yet delivered, oldest first; deleted
   *  comments are left out. */
  inbox(owner: string): Review[] {
    const out: Review[] = []
    for (const task of this.openTasks()) {
      if (task.owner !== owner) continue
      const entry = this.comments.get(task.id)
      if (!entry) continue
      const all = new Map(this.commentList(task.id).map((c) => [c.id, c]))
      for (const review of entry.reviews) {
        // A deleted comment is never delivered, so only the others count.
        const comments = review.commentIds.map((id) => all.get(id)).filter((c): c is Comment => !!c)
        if (comments.every((c) => entry.delivered.has(c.id))) continue
        out.push({ id: review.id, taskId: task.id, doc: review.doc, comments, createdAt: review.createdAt })
      }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  task(taskId: string): TaskView | undefined {
    return this.tasks.get(taskId)
  }

  /** The task as the website gets it: with its latest Start request. */
  served(task: TaskView): TaskView {
    return { ...task, start: this.latestStart(task.id) }
  }

  /** The task's latest Start request with its state; null when there is none. */
  latestStart(taskId: string): StartView | null {
    const record = this.starts.get(taskId)?.at(-1)
    return record ? this.startView(record) : null
  }

  /** One Start request of the task, by id. */
  start(taskId: string, startId: string): StartView | null {
    const record = this.starts.get(taskId)?.find((s) => s.id === startId)
    return record ? this.startView(record) : null
  }

  private startView(record: StartRecord): StartView {
    const answer = this.answers.get(record.id)
    return { ...record, state: answer?.state ?? 'waiting', reason: answer?.reason ?? null }
  }

  /** Waiting Start requests of the owner's open tasks, oldest first: what RPI Runner should start. */
  waitingStarts(owner: string): StartRequest[] {
    const out: StartRequest[] = []
    for (const task of this.openTasks()) {
      if (task.owner !== owner) continue
      for (const record of this.starts.get(task.id) ?? []) {
        if (!this.answers.has(record.id)) out.push({ id: record.id, taskId: task.id, phase: record.phase, createdAt: record.createdAt })
      }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  /** Every task with no closedAt, oldest first. */
  openTasks(): TaskView[] {
    return [...this.tasks.values()]
      .filter((task) => !task.closedAt)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  /** Open tasks grouped by project, projects by name. A project with no open task is not listed. */
  projects(): Project[] {
    const byName = new Map<string, TaskView[]>()
    for (const task of this.openTasks()) {
      const list = byName.get(task.project) ?? []
      list.push(task)
      byName.set(task.project, list)
    }
    return [...byName.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, tasks]) => ({ name, tasks: tasks.map((t) => this.served(t)) }))
  }

  /** The live (not revoked) key record with this SHA-256. */
  keyOf(keyHash: string): KeyRecord | null {
    for (const record of this.keys.values()) {
      if (record.sha256 === keyHash && !this.revoked.has(record.keyId)) return record
    }
    return null
  }

  /** Whether the key is known and not revoked: a website session lives as long as its key. */
  isLive(keyId: string): boolean {
    return this.keys.has(keyId) && !this.revoked.has(keyId)
  }

  /** The owner name of a live (not revoked) key, from the key's SHA-256. */
  ownerOf(keyHash: string): string | null {
    return this.keyOf(keyHash)?.name ?? null
  }

  keyList(): KeyView[] {
    return [...this.keys.values()]
      .map((record) => ({ ...record, revoked: this.revoked.has(record.keyId) }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.keyId.localeCompare(b.keyId))
  }
}

function parse<T>(text: string | null): T | null {
  if (text === null) return null
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}
