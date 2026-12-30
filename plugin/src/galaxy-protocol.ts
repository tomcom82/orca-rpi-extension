// The RPI Runner <-> galaxy server HTTP contract, declared once. galaxy/server and galaxy/web
// import this file through the "@protocol" path alias, so it stays free of `orca` imports and of
// Node-only APIs: pure types plus a few constants.

/** Sent as `X-Galaxy-Protocol` on every runner request; the server answers 426 to anything else. */
export const GALAXY_PROTOCOL = 1

export const PROTOCOL_HEADER = 'X-Galaxy-Protocol'

/** Task ids are random ids made by RPI Runner; nothing else reaches an S3 key. */
export const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** Document names: a top-level Markdown file of the task directory, never a path. */
export const DOC_NAME_PATTERN = /^[A-Za-z0-9._-]+\.md$/

/** Phase ids, as RPI Runner's workflows name them: `prd`, `structure-outline`, `egm-draft`… */
export const PHASE_ID_PATTERN = /^[a-z0-9-]{1,40}$/

/** A task's result link: http or https only, as it becomes an `href` on the website. */
export const RESULT_URL_PATTERN = /^https?:\/\/[^\s]+$/i

/** What RPI Runner sends for a task: `PUT /api/tasks/:taskId`. */
export type TaskState = {
  /** Orca project name; the star when `remote` gives no name. */
  project: string
  /** The worktree's `origin` URL, without login. Optional: the server names the star
   *  `owner/repo` from it and stores only that name. */
  remote?: string | null
  /** Orca workspace name: the planet's label. */
  worktree: string
  branch: string | null
  /** The task directory, e.g. `.agents/artifacts/<task>`. */
  taskDir: string
  /** RPI Runner workflow id. */
  workflow: string
  /** The furthest done phase. */
  phase: string | null
  ready: boolean
  /** An agent in the worktree is working right now. Optional: a runner from before it sends none,
   *  which reads as false. */
  working?: boolean
  /** The phase that agent works on, when RPI Runner knows it: the reviewed document's phase for an
   *  iterate chat, else the phase it launched last. Null or missing: unknown. */
  workingOn?: string | null
  result: { kind: 'pr' | 'doc'; url: string } | null
  /** File names present in the task directory. */
  docs: string[]
}

/** A task as the server stores and serves it: the runner's state plus what the server stamps. */
export type TaskView = TaskState & {
  id: string
  /** The name of the key that created the task. */
  owner: string
  /** ISO time of the first `PUT`; the planet's age ring. */
  createdAt: string
  /** ISO time the worktree went away; a closed task takes no more writes. */
  closedAt: string | null
  /** The latest Start request from the website, as the server serves it; never in task.json. */
  start?: StartView | null
}

/** A Start request: the lead pressed Start <phase> on the website; RPI Runner starts it or says
 *  why not. `waiting` until it answers. */
export type StartState = 'waiting' | 'started' | 'refused'
export type StartView = { id: string; phase: string; createdAt: string; state: StartState; reason: string | null }

/** A waiting Start request, as RPI Runner reads it from `GET /api/starts`. */
export type StartRequest = { id: string; taskId: string; phase: string; createdAt: string }

/** `GET /api/galaxy`: open tasks grouped by project. */
export type Project = { name: string; tasks: TaskView[] }

export type CommentState = 'draft' | 'sent' | 'delivered' | 'resolved'

/** A paragraph comment from the website. */
export type Comment = {
  id: string
  doc: string
  /** The line, from 1, where the comment's block starts in the current document: the server moves
   *  it each time the document is uploaded again. */
  paragraphLine: number
  text: string
  author: string
  createdAt: string
  state: CommentState
  /** Its paragraph was deleted outright; `paragraphLine` is then the next paragraph. Stays true. */
  removed: boolean
  /** The text of the block when the comment was written; null for comments from before quotes. */
  quote: string | null
}

/** A sent review, as RPI Runner reads it from `GET /api/inbox`. */
export type Review = { id: string; taskId: string; doc: string; comments: Comment[]; createdAt: string }

/** Someone connected to the galaxy right now, by key name: with the website open, with RPI Runner
 *  syncing, or both. */
export type PresenceView = { name: string; website: boolean; runner: boolean }

/** Server-Sent Events on `GET /api/events`; the SSE event name is `type`, the data is the JSON. */
export type GalaxyEvent =
  | { type: 'task.updated'; task: TaskView }
  | { type: 'task.closed'; taskId: string; project: string; closedAt: string }
  | { type: 'comments.changed'; taskId: string; doc: string }
  | { type: 'start.changed'; taskId: string; start: StartView | null }
  /** Everyone connected, sent whole whenever it changes and to each stream as it opens. */
  | { type: 'presence.changed'; people: PresenceView[] }

/** `POST /api/login` and `GET /api/session`: whom the website session belongs to (a key name). */
export type SessionView = { name: string }

/** The body of every error response. */
export type ErrorBody = { error: string }
