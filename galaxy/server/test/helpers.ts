import { GALAXY_PROTOCOL, type TaskState, type TaskView } from '@protocol'
import { createApp, type Deps } from '../src/app'
import { EventHub } from '../src/events'
import { GalaxyIndex, keyRecordKey, sha256, type KeyRecord } from '../src/galaxy-index'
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

export async function setup(store: BlobStore = seededStore()) {
  let clock = Date.parse('2026-12-21T10:00:00.000Z')
  let ids = 0
  const deps: Deps = {
    store,
    index: await GalaxyIndex.load(store),
    events: new EventHub(),
    now: () => new Date(clock),
    newId: () => `id-${++ids}`,
  }
  const app = createApp(deps)
  const published: unknown[] = []
  deps.events.subscribe((event) => published.push(event))
  return {
    app,
    deps,
    store,
    published,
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

export const PRD = '04-prd-3d-artifact-viewer.md'

/** A website comment, as the reader posts it. */
export function postComment(app: App, taskId: string, body: Record<string, unknown>) {
  return app.request(`/api/tasks/${taskId}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Send review on the website. */
export function postReview(app: App, taskId: string, doc: string) {
  return app.request(`/api/tasks/${taskId}/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc }),
  })
}

/** The lead editing a draft on the website. */
export function editComment(app: App, taskId: string, commentId: string, text: unknown) {
  return app.request(`/api/tasks/${taskId}/comments/${commentId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
}

/** The lead deleting a draft on the website. */
export function deleteComment(app: App, taskId: string, commentId: string) {
  return app.request(`/api/tasks/${taskId}/comments/${commentId}`, { method: 'DELETE' })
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
