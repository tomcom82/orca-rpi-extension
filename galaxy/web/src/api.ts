// The website's side of the API: same origin as the page, so the session cookie goes along by
// itself. Everything lands in state actions.
import type { Comment, GalaxyEvent, Project, Review, SessionView, StartView } from '@protocol'
import { me } from './session'
import {
  applyEvent,
  connection,
  noteComments,
  online,
  openReader,
  readerDoc,
  readerShows,
  setGalaxy,
  setReaderComments,
  setReaderError,
  setReaderText,
} from './state'

const EVENT_TYPES: GalaxyEvent['type'][] = ['task.updated', 'task.closed', 'comments.changed', 'start.changed', 'presence.changed']

/** The raw Markdown of a document. */
export function docUrl(taskId: string, name: string): string {
  return `/api/tasks/${encodeURIComponent(taskId)}/docs/${encodeURIComponent(name)}`
}

/** A 401 means the session is gone (expired, or its key revoked): back to the login card. */
function signedOut(response: Response): void {
  if (response.status === 401) me.value = null
}

/** `GET /api/galaxy` → every open task. */
export async function loadGalaxy(): Promise<void> {
  const response = await fetch('/api/galaxy', { headers: { Accept: 'application/json' } })
  if (!response.ok) {
    signedOut(response)
    throw new Error(`GET /api/galaxy answered ${response.status}`)
  }
  setGalaxy((await response.json()) as Project[])
}

const commentsUrl = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}/comments`

/** The server's `{ error }`, or the status when the body has none. */
async function reasonOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === 'string') return body.error
  } catch {
    // Not JSON.
  }
  return `HTTP ${response.status}`
}

async function failure(response: Response, what: string): Promise<Error> {
  signedOut(response)
  return new Error(`${what}: ${await reasonOf(response)}`)
}

/** `GET /api/session`: sets `me` to the name signed in, or null when nobody is. */
export async function whoAmI(): Promise<void> {
  try {
    const response = await fetch('/api/session', { headers: { Accept: 'application/json' } })
    me.value = response.ok ? ((await response.json()) as SessionView).name : null
  } catch (error) {
    // Server unreachable: show the login card, which says so when tried.
    console.error('galaxy: checking the session failed', error)
    me.value = null
  }
}

/** `POST /api/login` with the personal API key; sets `me`, or throws the server's reason. */
export async function login(key: string): Promise<void> {
  const response = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  })
  if (!response.ok) throw new Error(await reasonOf(response))
  me.value = ((await response.json()) as SessionView).name
}

/** `POST /api/logout`; signed out here even when the server cannot be reached. */
export async function logout(): Promise<void> {
  try {
    await fetch('/api/logout', { method: 'POST' })
  } finally {
    me.value = null
  }
}

/** Opens a document in the reader and loads its text and comments. */
export function openDoc(taskId: string, doc: string): Promise<void> {
  openReader(taskId, doc)
  return reloadReader()
}

/** Loads the open document's Markdown and comments again, as after an SSE event. */
export async function reloadReader(): Promise<void> {
  const open = readerDoc()
  if (!open) return
  const { taskId, doc } = open
  try {
    const [text, comments] = await Promise.all([fetchDoc(taskId, doc), fetchComments(taskId, doc)])
    setReaderText(taskId, doc, text)
    setReaderComments(taskId, doc, comments)
  } catch (error) {
    setReaderError(taskId, doc, (error as Error).message)
  }
}

async function fetchDoc(taskId: string, doc: string): Promise<string> {
  const response = await fetch(docUrl(taskId, doc), { headers: { Accept: 'text/markdown' } })
  if (!response.ok) throw await failure(response, `Could not load ${doc}`)
  return response.text()
}

async function fetchComments(taskId: string, doc: string): Promise<Comment[]> {
  const response = await fetch(`${commentsUrl(taskId)}?doc=${encodeURIComponent(doc)}`, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw await failure(response, 'Could not load the comments')
  return (await response.json()) as Comment[]
}

async function reloadComments(taskId: string, doc: string): Promise<void> {
  setReaderComments(taskId, doc, await fetchComments(taskId, doc))
}

/** Saves a paragraph comment at once; it stays a draft until Send review. `quote` is the block's
 *  text, kept with the comment in case the agent deletes the paragraph. */
export async function postComment(taskId: string, doc: string, paragraphLine: number, text: string, quote: string): Promise<Comment> {
  const response = await fetch(commentsUrl(taskId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc, paragraphLine, text, quote }),
  })
  if (!response.ok) throw await failure(response, 'Could not save the comment')
  const comment = (await response.json()) as Comment
  await reloadComments(taskId, doc).catch(() => undefined)
  return comment
}

/** New text for a comment not yet sent; the server refuses one already in a review. */
export async function editComment(taskId: string, doc: string, commentId: string, text: string): Promise<Comment> {
  const response = await fetch(`${commentsUrl(taskId)}/${encodeURIComponent(commentId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  if (!response.ok) throw await failure(response, 'Could not save the comment')
  const comment = (await response.json()) as Comment
  await reloadComments(taskId, doc).catch(() => undefined)
  return comment
}

/** Takes back a comment not yet sent; the server refuses one already in a review. */
export async function deleteComment(taskId: string, doc: string, commentId: string): Promise<void> {
  const response = await fetch(`${commentsUrl(taskId)}/${encodeURIComponent(commentId)}`, { method: 'DELETE' })
  if (!response.ok) throw await failure(response, 'Could not delete the comment')
  await reloadComments(taskId, doc).catch(() => undefined)
}

/** Send review: hands every draft comment of the document to RPI Runner. */
export async function sendReview(taskId: string, doc: string): Promise<Review> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc }),
  })
  if (!response.ok) throw await failure(response, 'Could not send the review')
  const review = (await response.json()) as Review
  await reloadComments(taskId, doc).catch(() => undefined)
  return review
}

/** Start <phase>: asks RPI Runner to start the task's next phase; it answers within ~10 s, and the
 *  answer arrives as a `start.changed` event. */
export async function startPhase(taskId: string, phase: string): Promise<StartView> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/starts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phase }),
  })
  if (!response.ok) throw await failure(response, 'Could not ask RPI Runner to start it')
  return (await response.json()) as StartView
}

/** What the open reader reloads for an event: comments of its document, or, once the task
 *  changed (a revision synced), the document too. */
export function followEvent(event: GalaxyEvent): void {
  if (event.type === 'comments.changed') {
    if (readerShows(event.taskId, event.doc)) void reloadReader()
    // Outside the reader the comments are loaded only for the toasts (picked up, resolved).
    else void fetchComments(event.taskId, event.doc).then((list) => noteComments(event.taskId, event.doc, list), () => undefined)
  } else if (event.type === 'task.updated' && readerShows(event.task.id)) void reloadReader()
}

/** Subscribes to `/api/events`. EventSource reconnects by itself; after a gap the galaxy is
 *  loaded again, since events sent while disconnected are lost. Returns a close function. */
export function openEvents(): () => void {
  const source = new EventSource('/api/events')
  let dropped = false
  source.onopen = () => {
    connection.value = 'live'
    if (dropped) {
      dropped = false
      loadGalaxy().catch((error) => console.error('galaxy: reload failed', error))
      void reloadReader()
    }
  }
  source.onerror = () => {
    dropped = true
    connection.value = 'offline'
    // Who is connected is unknown until the stream is back; it then sends the list first.
    online.value = []
    // A 401 closes an EventSource for good, without saying why: ask whether the session still holds.
    if (source.readyState === EventSource.CLOSED) void whoAmI()
  }
  for (const type of EVENT_TYPES) {
    source.addEventListener(type, (message) => {
      try {
        const event = JSON.parse((message as MessageEvent<string>).data) as GalaxyEvent
        applyEvent(event)
        followEvent(event)
      } catch (error) {
        console.error(`galaxy: bad ${type} event`, error)
      }
    })
  }
  return () => source.close()
}
