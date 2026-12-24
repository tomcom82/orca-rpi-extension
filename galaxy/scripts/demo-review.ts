// npm run demo-review -- <taskId> [doc] --key <API key> [--url http://localhost:8787]
// The reviewer's part of the end-to-end demo, without a browser: signs in with the personal API key
// (--key or GALAXY_KEY), comments on two paragraphs of a document (the first heading and the first
// paragraph) and presses Send review, through the same endpoints the website uses. Without [doc] it
// picks the newest numbered document of the task. RPI Runner then picks the review up from its
// inbox within 10 s.
import type { Comment, Project, Review, TaskView } from '@protocol'
import { pathToFileURL } from 'node:url'
import { blocks } from '../web/src/markdown.ts'

export type DemoOptions = {
  /** The galaxy server, e.g. http://localhost:8787. */
  url: string
  /** The personal API key the script signs in with, as on the website. */
  key: string
  taskId: string
  doc?: string
  /** Replaced in tests. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  print?: (line: string) => void
}

/** Posts two comments on the document and sends the review; answers the review. */
export async function demoReview(options: DemoOptions): Promise<Review> {
  const fetchIt = options.fetch ?? fetch
  const print = options.print ?? (() => {})
  const base = options.url.replace(/\/+$/, '')
  const task = `${base}/api/tasks/${encodeURIComponent(options.taskId)}`

  async function json<T>(response: Response, what: string): Promise<T> {
    const body = (await response.json().catch(() => null)) as (T & { error?: unknown }) | null
    if (!response.ok) throw new Error(`${what}: ${typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`}`)
    return body as T
  }

  // Sign in as the website does; the session cookie goes along on every call after.
  const signIn = await fetchIt(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: options.key }),
  })
  const who = await json<{ name: string }>(signIn, 'Could not sign in')
  const cookie = /^([^;]+)/.exec(signIn.headers.get('Set-Cookie') ?? '')?.[1]
  if (!cookie) throw new Error('Could not sign in: the server set no session cookie')
  print(`Signed in as ${who.name}`)
  const call = (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('Cookie', cookie)
    return fetchIt(url, { ...init, headers })
  }

  const galaxy = await json<Project[]>(await call(`${base}/api/galaxy`), 'Could not read the galaxy')
  const found: TaskView | undefined = galaxy.flatMap((p) => p.tasks).find((t) => t.id === options.taskId)
  if (!found) throw new Error(`No open task ${options.taskId} on ${base}; open tasks: ${galaxy.flatMap((p) => p.tasks.map((t) => t.id)).join(', ') || 'none'}`)

  const doc = options.doc ?? [...found.docs].filter((name) => /^\d+-.+\.md$/.test(name)).sort().pop()
  if (!doc) throw new Error(`Task ${options.taskId} has no numbered document; name one`)
  const response = await call(`${task}/docs/${encodeURIComponent(doc)}`)
  if (!response.ok) await json(response, `Could not read ${doc}`)
  const text = await response.text()

  // The same blocks the reader offers a comment button on. Front matter renders as blocks too, so
  // the title (the first h1) comes first, then the first paragraph after it.
  const all = blocks(text)
  const heading = all.find((b) => b.tag === 'h1') ?? all.find((b) => /^h[1-6]$/.test(b.tag))
  const paragraph = all.slice(heading ? all.indexOf(heading) + 1 : 0).find((b) => b.tag === 'p')
  const picked = [heading, paragraph].filter((b) => b !== undefined)
  for (const b of all) if (picked.length < 2 && !picked.includes(b)) picked.push(b)
  if (picked.length < 2) throw new Error(`${doc} has fewer than two paragraphs to comment on`)

  const notes = ['Demo review: make this heading say what the section decides.', 'Demo review: add one concrete example here.']
  for (const [i, b] of picked.slice(0, 2).entries()) {
    const comment = await json<Comment>(
      await call(`${task}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc, paragraphLine: b.line, text: notes[i] }),
      }),
      'Could not save a comment',
    )
    print(`Comment ${comment.id} on line ${b.line}: ${b.text.slice(0, 60)}`)
  }

  const review = await json<Review>(
    await call(`${task}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc }),
    }),
    'Could not send the review',
  )
  print(`Sent review ${review.id} of ${doc} with ${review.comments.length} comments; RPI Runner picks it up within 10 s.`)
  return review
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const option = (name: string) => {
    const at = args.indexOf(name)
    return at >= 0 ? args.splice(at, 2)[1] : undefined
  }
  const url = option('--url') ?? (process.env.GALAXY_URL || 'http://localhost:8787')
  const key = option('--key') ?? process.env.GALAXY_KEY
  const [taskId, doc] = args
  if (!taskId || !url || !key) {
    console.log('usage: npm run demo-review -- <taskId> [doc] --key <API key> [--url http://localhost:8787]')
    console.log('       (or set GALAXY_KEY instead of --key)')
    process.exit(2)
  }
  try {
    await demoReview({ url, key, taskId, doc, print: (line) => console.log(line) })
  } catch (error) {
    console.error((error as Error).message)
    process.exit(1)
  }
}
