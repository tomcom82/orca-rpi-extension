import { GALAXY_PROTOCOL, type GalaxyEvent, type TaskState, type TaskView } from '@protocol'
import { createApp, type Deps } from '../src/app'
import { EventHub } from '../src/events'
import { GalaxyIndex, keyRecordKey, sha256, type KeyRecord } from '../src/galaxy-index'
import { Presence } from '../src/presence'
import { memoryStore, type BlobStore } from '../src/store'

export const TOM_KEY = 'rpi_live_tom-secret'
export const ALICE_KEY = 'rpi_live_alice-secret'

export function keyRecord(keyId: string, name: string, key: string): KeyRecord {
  return { keyId, name, sha256: sha256(key), createdAt: '2026-12-01T00:00:00.000Z' }
}

/** A store with keys for tom (k-tom) and alice (k-alice). */
export function seededStore(extra: Record<string, string> = {}): BlobStore {
  return memoryStore({
    [keyRecordKey('k-tom')]: JSON.stringify(keyRecord('k-tom', 'tom', TOM_KEY)),
    [keyRecordKey('k-alice')]: JSON.stringify(keyRecord('k-alice', 'alice', ALICE_KEY)),
    ...extra,
  })
}

/** Signs session cookies in tests. */
export const TEST_SESSION_SECRET = 'test-session-secret'

export async function setup(
  store: BlobStore = seededStore(),
  {
    secure = false,
    checkMs,
    webRoot,
    docsRoot,
  }: { secure?: boolean; checkMs?: number; webRoot?: string; docsRoot?: string } = {},
) {
  let clock = Date.parse('2026-12-21T10:00:00.000Z')
  let ids = 0
  const events = new EventHub()
  const now = () => new Date(clock)
  const deps: Deps = {
    store,
    index: await GalaxyIndex.load(store),
    events,
    presence: new Presence(events, now),
    now,
    newId: () => `id-${++ids}`,
    session: { secret: TEST_SESSION_SECRET, secure, checkMs },
    webRoot,
    docsRoot,
  }
  const app = createApp(deps)
  // Task, comment and start events in `published`; who is connected, apart in `presence`.
  const published: unknown[] = []
  const presence: Extract<GalaxyEvent, { type: 'presence.changed' }>[] = []
  deps.events.subscribe((event) => (event.type === 'presence.changed' ? presence.push(event) : published.push(event)))
  return {
    app,
    deps,
    store,
    published,
    presence,
    advance(ms: number) {
      clock += ms
    },
  }
}

export function runnerHeaders(key: string = TOM_KEY, extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${key}`, 'X-Galaxy-Protocol': String(GALAXY_PROTOCOL), ...extra }
}

export function taskState(overrides: Partial<TaskState> = {}): TaskState {
  return {
    project: 'orca-rpi-extension',
    worktree: 'bobtail',
    branch: 'Tom-Ritense/bobtail',
    taskDir: '.agents/artifacts/3d-artifact-viewer',
    workflow: 'rpi',
    phase: 'prd',
    ready: false,
    result: null,
    docs: ['01-request-3d-artifact-viewer.md'],
    ...overrides,
  }
}

type App = Awaited<ReturnType<typeof setup>>['app']

/** A response body typed as the API documents it. */
export function json<T = TaskView>(res: Response): Promise<T> {
  return res.json() as Promise<T>
}

export function putTask(app: App, taskId: string, body: unknown = taskState(), key: string = TOM_KEY) {
  return app.request(`/api/tasks/${taskId}`, {
    method: 'PUT',
    headers: runnerHeaders(key, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  })
}

export function putDoc(app: App, taskId: string, name: string, text: string, key: string = TOM_KEY) {
  return app.request(`/api/tasks/${taskId}/docs/${name}`, {
    method: 'PUT',
    headers: runnerHeaders(key, { 'Content-Type': 'text/markdown' }),
    body: text,
  })
}

export function closeTask(app: App, taskId: string, key: string = TOM_KEY) {
  return app.request(`/api/tasks/${taskId}/close`, { method: 'POST', headers: runnerHeaders(key) })
}

/** Signs in on the website with the key: `POST /api/login`. */
export function postLogin(app: App, key: unknown) {
  return app.request('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  })
}

/** The Cookie header a browser sends after signing in with the key. */
export async function login(app: App, key: string = TOM_KEY): Promise<string> {
  const res = await postLogin(app, key)
  if (res.status !== 200) throw new Error(`login answered ${res.status}`)
  const cookie = /^([^;]+)/.exec(res.headers.get('Set-Cookie') ?? '')?.[1]
  if (!cookie) throw new Error('login set no cookie')
  return cookie
}

export const PRD = '04-prd-3d-artifact-viewer.md'

/** A website request with a session: the cookie given, or tom's from `login`. */
export async function webRequest(app: App, path: string, init: RequestInit = {}, cookie?: string) {
  const headers = new Headers(init.headers)
  headers.set('Cookie', cookie ?? (await login(app)))
  return app.request(path, { ...init, headers })
}

/** A website comment, as the reader posts it. */
export function postComment(app: App, taskId: string, body: Record<string, unknown>, cookie?: string) {
  return webRequest(
    app,
    `/api/tasks/${taskId}/comments`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    cookie,
  )
}

/** Send review on the website. */
export function postReview(app: App, taskId: string, doc: string, cookie?: string) {
  return webRequest(
    app,
    `/api/tasks/${taskId}/reviews`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc }) },
    cookie,
  )
}

/** Editing a draft on the website. */
export function editComment(app: App, taskId: string, commentId: string, text: unknown, cookie?: string) {
  return webRequest(
    app,
    `/api/tasks/${taskId}/comments/${commentId}`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) },
    cookie,
  )
}

/** Deleting a draft on the website. */
export function deleteComment(app: App, taskId: string, commentId: string, cookie?: string) {
  return webRequest(app, `/api/tasks/${taskId}/comments/${commentId}`, { method: 'DELETE' }, cookie)
}

/** RPI Runner marking comments delivered or resolved. */
export function markComments(app: App, taskId: string, marker: 'delivered' | 'resolved', ids: string[], key: string = TOM_KEY) {
  return app.request(`/api/tasks/${taskId}/comments/${marker}`, {
    method: 'POST',
    headers: runnerHeaders(key, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ ids }),
  })
}

export function getInbox(app: App, key: string = TOM_KEY) {
  return app.request('/api/inbox', { headers: runnerHeaders(key) })
}

/** Every key under the prefix. */
export async function keysUnder(store: BlobStore, prefix: string): Promise<string[]> {
  const keys: string[] = []
  for await (const key of store.list(prefix)) keys.push(key)
  return keys
}
