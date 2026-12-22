// The website's side of the API: same origin as the page, no key. Everything lands in state actions.
import type { Comment, GalaxyEvent, Project, Review, StartView } from '@protocol'
import {
  applyEvent,
  connection,
  noteComments,
  openReader,
  readerDoc,
  readerShows,
  setGalaxy,
  setReaderComments,
  setReaderError,
  setReaderText,
} from './state'

const EVENT_TYPES: GalaxyEvent['type'][] = ['task.updated', 'task.closed', 'comments.changed', 'start.changed']

/** The raw Markdown of a document. */
export function docUrl(taskId: string, name: string): string {
  return `/api/tasks/${encodeURIComponent(taskId)}/docs/${encodeURIComponent(name)}`
}

/** `GET /api/galaxy` → every open task. */
export async function loadGalaxy(): Promise<void> {
  const response = await fetch('/api/galaxy', { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`GET /api/galaxy answered ${response.status}`)
  setGalaxy((await response.json()) as Project[])
}

const commentsUrl = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}/comments`

async function failure(response: Response, what: string): Promise<Error> {
  let reason = `HTTP ${response.status}`
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === 'string') reason = body.error
  } catch {
    // Not JSON.
  }
  return new Error(`${what}: ${reason}`)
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

/** Saves a paragraph comment at once; it stays a draft until Send review. */
export async function postComment(taskId: string, doc: string, paragraphLine: number, text: string): Promise<Comment> {
  const response = await fetch(commentsUrl(taskId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc, paragraphLine, text }),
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
