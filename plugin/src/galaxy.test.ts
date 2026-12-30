// Runs the galaxy sync inside the worker over a mock host, with worktree folders on disk and a
// stand-in galaxy server behind `http.fetch`.
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from 'orca'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import * as galaxy from './galaxy'
import type { Comment, Review, StartRequest, TaskState } from './galaxy-protocol'
import * as main from './worker'

const URL = 'http://galaxy.test'
const TASK_DIR = '.agents/artifacts/feature-x'

type Sent = { method: string; path: string; body: string | undefined; headers: Record<string, string> }

let root = ''
let worktree = ''
let checkout = ''
/** Every request but GETs (the inbox poll and /api/me), which land in `gets`. */
let sent: Sent[] = []
let gets: string[] = []
let timers = 0
/** The latest timer per interval: SCAN_MS scans, INBOX_MS polls. */
let ticks = new Map<number, () => unknown>()
/** The stand-in server's tasks; `closed` refuses writes as the real one does. */
let tasks = new Map<string, { closed: boolean }>()
/** Answers the next requests with this status instead, when set. */
let failWith: number | null = null
/** Sent reviews; the inbox lists those with a comment not yet marked delivered. */
let inbox: Review[] = []
let marks: { taskId: string; marker: string; ids: string[] }[] = []
/** What `agents.list` answers for the worktree. */
let agents: { state: 'working' | 'blocked' | 'waiting' | 'done' }[] = []
/** Waiting Start requests, and the answers RPI Runner posted; answers fail with 500 while set. */
let starts: StartRequest[] = []
let startAnswers: { taskId: string; id: string; state: string; reason?: string }[] = []
let answersFail = false
/** `agents.list` fails while set. */
let agentsFail = false
/** The args of each `orca` CLI call. */
let launches: string[][] = []
/** What `gh` answers, and where each call ran; it fails like a missing `gh` unless set. */
let gh: (() => string) | null = null
/** What `orca worktree list --json` answers: the PR Orca linked to each worktree. */
let orcaTrees: { path: string; projectId: string; linkedPR: number | null }[] = []
let orcaListCalls = 0
let ghCalls: { args: string[]; cwd: string | undefined }[] = []
/** What `git remote get-url origin` answers; it fails like a repository without `origin` while null. */
let gitOrigin: string | null = null
let gitCalls: { args: string[]; cwd: string | undefined }[] = []

function reply(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

const delivered = (id: string) => marks.some((m) => m.marker === 'delivered' && m.ids.includes(id))

/** Routes like galaxy/server/src/routes-runner.ts. */
function server(method: string, path: string, body?: string): Response {
  if (failWith) return reply(failWith, { error: `failed with ${failWith}` })
  if (method === 'GET' && path === '/api/me') return reply(200, { owner: 'tom' })
  if (method === 'GET' && path === '/api/inbox') {
    return reply(200, inbox.filter((r) => !r.comments.every((c) => delivered(c.id))))
  }
  if (method === 'GET' && path === '/api/starts') {
    return reply(200, starts.filter((st) => !startAnswers.some((a) => a.id === st.id)))
  }
  const answer = /^\/api\/tasks\/([^/]+)\/starts\/([^/]+)\/(started|refused)$/.exec(path)
  if (method === 'POST' && answer) {
    if (answersFail) return reply(500, { error: 'disk full' })
    const { reason } = JSON.parse(body ?? '{}') as { reason?: string }
    startAnswers.push({ taskId: decodeURIComponent(answer[1]), id: decodeURIComponent(answer[2]), state: answer[3], ...(reason ? { reason } : {}) })
    return reply(200, {})
  }
  const marker = /^\/api\/tasks\/([^/]+)\/comments\/(delivered|resolved)$/.exec(path)
  if (method === 'POST' && marker) {
    const taskId = decodeURIComponent(marker[1])
    if (tasks.get(taskId)?.closed) return reply(409, { error: 'task is closed' })
    marks.push({ taskId, marker: marker[2], ids: (JSON.parse(body ?? '{}') as { ids: string[] }).ids })
    return reply(200, {})
  }
  const m = /^\/api\/tasks\/([^/]+)(\/docs\/[^/]+|\/close)?$/.exec(path)
  if (!m) return reply(404, { error: 'no route' })
  const id = decodeURIComponent(m[1])
  const task = tasks.get(id)
  if (method === 'PUT' && !m[2]) {
    if (task?.closed) return reply(409, { error: 'task is closed' })
    tasks.set(id, { closed: false })
    return reply(task ? 200 : 201, { id, owner: 'tom' })
  }
  if (method === 'PUT') {
    if (task?.closed) return reply(409, { error: 'task is closed' })
    if (!task) return reply(404, { error: 'unknown task: PUT the task first' })
    return new Response(null, { status: 204 })
  }
  if (!task) return reply(404, { error: 'unknown task' })
  task.closed = true
  return reply(200, { id, closedAt: 'now' })
}

beforeEach(async () => {
  sent = []
  gets = []
  timers = 0
  ticks = new Map()
  tasks = new Map()
  failWith = null
  inbox = []
  marks = []
  agents = []
  agentsFail = false
  starts = []
  startAnswers = []
  answersFail = false
  launches = []
  gh = null
  ghCalls = []
  gitOrigin = null
  gitCalls = []
  orcaTrees = []
  orcaListCalls = 0
  main.clock.now = () => Date.now()
  main.clock.every = (ms, fn) => {
    timers++
    ticks.set(ms, fn)
    return () => {}
  }
  main.cli.run = async (file, args, cwd) => {
    if (file === 'gh') {
      ghCalls.push({ args, cwd })
      if (!gh) throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })
      return gh()
    }
    if (file === 'git') {
      gitCalls.push({ args, cwd })
      if (gitOrigin === null) throw new Error("error: No such remote 'origin'")
      return `${gitOrigin}\n`
    }
    if (args[0] === 'worktree' && args[1] === 'list') {
      orcaListCalls++
      return JSON.stringify({ id: 'x', ok: true, result: { worktrees: orcaTrees } })
    }
    launches.push(args)
    return JSON.stringify({ ok: true })
  }
  galaxy.http.fetch = async (url, init) => {
    const path = url.replace(URL, '')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? init.body : undefined
    if (method === 'GET') gets.push(path)
    else sent.push({ method, path, body, headers: (init?.headers ?? {}) as Record<string, string> })
    return server(method, path, body)
  }
  root = await mkdtemp(join(tmpdir(), 'rpi-galaxy-'))
  checkout = join(root, 'main')
  worktree = join(root, 'feature-x')
  await mkdir(join(worktree, TASK_DIR), { recursive: true })
  await mkdir(join(checkout, '.agents/artifacts/on-main'), { recursive: true })
  await writeFile(join(checkout, '.agents/artifacts/on-main/01-request-on-main.md'), '# main\n')
  await doc('01-request-x.md')
  await doc('02-research-questions-x.md')
})

afterEach(() => rm(root, { recursive: true, force: true }))

const doc = (name: string, text = `# ${name}\n`) => writeFile(join(worktree, TASK_DIR, name), text)

const ON = { galaxySync: true, galaxyUrl: URL, orcaPath: '/bin/orca' }

function host(
  settings: Record<string, JsonValue> = ON,
  storage: Record<string, JsonValue> = {},
  secrets: Record<string, string> = { galaxyKey: 'rpi_live_test' }
) {
  return mockHost({
    settings,
    storage,
    secrets,
    results: {
      'workspace.readContext': { branch: 'feature/x', displayName: 'feature-x', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-main', kind: 'worktree', name: 'main', project: 'shop', projectId: 'p1', path: checkout, branch: 'refs/heads/main', hostId: 'local' },
          { id: 'ws-1', kind: 'worktree', name: 'feature-x', project: 'shop', projectId: 'p1', path: worktree, branch: 'refs/heads/feature/x', hostId: 'local' }
        ],
        truncated: false
      },
      'project.list': { projects: [{ id: 'p1', name: 'shop', kind: 'git', hostId: 'local', path: checkout }], truncated: false },
      'agents.list': () => {
        if (agentsFail) throw new Error('agents.list is not available')
        return { agents: agents.map((a) => ({ terminalId: 't1', title: 'claude', agent: 'claude', stateStartedAt: 0, ...a })) }
      }
    }
  })
}

async function start(h = host()) {
  const worker = await mountWorker(main, { host: h })
  await galaxy.idle()
  return worker
}

/** One 15 s round, finished. */
async function round(): Promise<void> {
  await ticks.get(galaxy.SCAN_MS)?.()
  await galaxy.idle()
}

/** One 10 s inbox poll, finished. */
async function poll(): Promise<void> {
  await ticks.get(galaxy.INBOX_MS)?.()
  await galaxy.idle()
}

const taskPuts = () => sent.filter((s) => s.method === 'PUT' && !s.path.includes('/docs/'))
const docPuts = () => sent.filter((s) => s.path.includes('/docs/')).map((s) => s.path.split('/docs/')[1])
const lastState = () => JSON.parse(taskPuts().at(-1)?.body ?? 'null') as TaskState

const done = (at: number) => ({
  workspaceId: 'ws-1',
  paneKey: 'pane-1',
  state: 'done' as const,
  receivedAt: at,
  mainAgent: { state: 'done' as const, outcome: 'success' as const, stateStartedAt: at }
})

test('switched off: no request and no timer, even with URL and key', async () => {
  const worker = await start(host({ galaxyUrl: URL }))
  await worker.emit('agent.status.changed', done(Date.now() + 1000))
  await galaxy.idle()
  assert.deepEqual(sent, [])
  assert.equal(timers, 0)
  const status = await worker.request('galaxy.status')
  assert.equal(status.enabled, false)
  assert.equal(status.switchedOn, false)
  assert.equal(status.hasKey, true)
  await worker.deactivate()
})

test('switched on without a key: no request and no timer', async () => {
  const worker = await start(host(ON, {}, {}))
  assert.deepEqual(sent, [])
  assert.equal(timers, 0)
  await worker.deactivate()
})

test('the first scan sends the task, then each document once; the next sends nothing', async () => {
  const worker = await start()
  // The task first: the server takes documents only for a task it knows.
  assert.equal(sent[0].method, 'PUT')
  assert.ok(!sent[0].path.includes('/docs/'))
  assert.equal(sent[0].headers.Authorization, 'Bearer rpi_live_test')
  assert.equal(sent[0].headers['X-Galaxy-Protocol'], '1')
  assert.deepEqual(docPuts(), ['01-request-x.md', '02-research-questions-x.md'])
  assert.equal(taskPuts().length, 1)
  const state = lastState()
  assert.equal(state.project, 'shop')
  assert.equal(state.worktree, 'feature-x')
  assert.equal(state.taskDir, TASK_DIR)
  assert.equal(state.phase, 'research-questions')
  assert.deepEqual(state.docs, ['01-request-x.md', '02-research-questions-x.md'])
  // One timer scans, one polls the inbox; both ran once at start.
  assert.equal(timers, 2)
  assert.deepEqual(gets, ['/api/me', '/api/starts', '/api/inbox'])

  const status = await worker.request('galaxy.status')
  assert.equal(status.owner, 'tom')
  assert.equal(status.error, null)

  const before = sent.length
  await round()
  assert.equal(sent.length, before)
  await worker.deactivate()
})

test('after a restart nothing already sent goes again', async () => {
  const h = host()
  const first = await mountWorker(main, { host: h })
  await galaxy.idle()
  await first.deactivate()
  const storage = h.data().storage as Record<string, JsonValue>
  sent = []
  const worker = await start(host(ON, storage))
  assert.deepEqual(sent, [])
  await worker.deactivate()
})

test('an edited document is the only one sent again', async () => {
  const worker = await start()
  sent = []
  await doc('02-research-questions-x.md', '# changed\n')
  await round()
  assert.deepEqual(docPuts(), ['02-research-questions-x.md'])
  assert.equal(taskPuts().length, 0)

  // A new document changes the task's document list too.
  sent = []
  await doc('03-research-x.md')
  await round()
  assert.deepEqual(docPuts(), ['03-research-x.md'])
  assert.equal(lastState().phase, 'research')
  await worker.deactivate()
})

test('skips the main checkout', async () => {
  const worker = await start()
  assert.ok(sent.length > 0)
  assert.ok(!docPuts().includes('01-request-on-main.md'))
  assert.ok(taskPuts().every((s) => (JSON.parse(s.body ?? '{}') as TaskState).worktree !== 'main'))
  await worker.deactivate()
})

test('a written PRD is ready once its agent reports done', async () => {
  await doc('03-research-x.md')
  await doc('04-prd-x.md')
  const worker = await start()
  assert.equal(lastState().phase, 'prd')
  assert.equal(lastState().workflow, 'prd')
  assert.equal(lastState().ready, false)

  await worker.emit('agent.status.changed', done(Date.now() + 1000))
  await galaxy.idle()
  assert.equal(lastState().ready, true)
  await worker.deactivate()
})

test('research alone is never ready: it advances on its own', async () => {
  await doc('03-research-x.md')
  const worker = await start()
  await worker.emit('agent.status.changed', done(Date.now() + 1000))
  await galaxy.idle()
  assert.equal(lastState().phase, 'research')
  assert.equal(lastState().ready, false)
  await worker.deactivate()
})

test('a removed worktree closes its task', async () => {
  const worker = await start()
  const id = taskPuts()[0].path.split('/').pop()
  await worker.emit('workspace.removed', { workspaceId: 'ws-1', kind: 'worktree', path: worktree })
  await galaxy.idle()
  assert.deepEqual(sent.at(-1), { ...sent.at(-1)!, method: 'POST', path: `/api/tasks/${id}/close` })
  const keys = Object.keys(worker.host.data().storage).filter((k) => k.startsWith('galaxy:task:'))
  assert.deepEqual(keys, [])
  await worker.deactivate()
})

test('a workspace switched off the galaxy closes its task and sends nothing; back on, it is a new task', async () => {
  const worker = await start()
  const first = taskPuts()[0].path.split('/').pop()

  const off = await worker.request('runner.configure', { galaxy: false })
  assert.equal(off.galaxy, false)
  await galaxy.idle()
  assert.deepEqual(sent.at(-1), { ...sent.at(-1)!, method: 'POST', path: `/api/tasks/${first}/close` })
  assert.equal(tasks.get(first!)?.closed, true)

  // An edit while off goes nowhere, on the next scan either.
  sent = []
  await doc('03-research-x.md')
  await round()
  assert.deepEqual(sent, [])

  const on = await worker.request('runner.configure', { galaxy: true })
  assert.equal(on.galaxy, true)
  await galaxy.idle()
  const second = taskPuts()[0]?.path.split('/').pop()
  assert.ok(second && second !== first, 'a new task id')
  assert.ok(docPuts().includes('03-research-x.md'))
  await worker.deactivate()
})

test('a worktree removed while Orca was closed is closed at start', async () => {
  tasks.set('gone-1', { closed: false })
  const record = { id: 'gone-1', path: join(root, 'gone'), taskDir: TASK_DIR, hashes: {}, sent: null }
  const worker = await start(host(ON, { [`galaxy:task:${record.path}:${TASK_DIR}`]: record }))
  assert.deepEqual(sent[0], { ...sent[0], method: 'POST', path: '/api/tasks/gone-1/close' })
  assert.equal(tasks.get('gone-1')?.closed, true)
  await worker.deactivate()
})

test('a refused key shows in galaxy.status', async () => {
  failWith = 401
  const worker = await start()
  const status = await worker.request('galaxy.status')
  assert.equal(status.enabled, true)
  assert.match(status.error ?? '', /API key/)
  assert.ok(worker.posts.some((p) => p.event === 'galaxy.changed'))
  // The Galaxy tab's log: newest first, the refusal as an error after the start.
  assert.equal(status.log[0].level, 'error')
  assert.match(status.log[0].message, /API key/)
  assert.ok(status.log.some((e) => e.level === 'info' && e.message === 'syncing to http://galaxy.test'))

  // Once the server takes the key again, the error clears; the log keeps it.
  failWith = null
  await round()
  const after = await worker.request('galaxy.status')
  assert.equal(after.error, null)
  assert.ok(after.log.some((e) => e.level === 'error'))
  await worker.deactivate()
})

test('a task closed on the server is no longer sent', async () => {
  const worker = await start()
  const id = taskPuts()[0].path.split('/').pop()!
  tasks.get(id)!.closed = true
  await doc('03-research-x.md')
  sent = []
  await round()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].path, `/api/tasks/${id}/docs/03-research-x.md`)
  sent = []
  await doc('04-prd-x.md')
  await round()
  assert.deepEqual(sent, [])
  await worker.deactivate()
})

test('connect saves the URL and key and answers who the server took it for', async () => {
  const worker = await start(host({ galaxySync: true }, {}, {}))
  assert.equal(sent.length, 0)
  const status = await worker.request('galaxy.connect', { url: `${URL}/`, key: 'rpi_live_new' })
  assert.equal(status.enabled, true)
  assert.equal(status.url, URL)
  assert.equal(status.owner, 'tom')
  assert.equal(worker.host.data().secrets.galaxyKey, 'rpi_live_new')
  assert.equal(sent[0].headers.Authorization, 'Bearer rpi_live_new')
  await assert.rejects(worker.request('galaxy.connect', { url: 'localhost', key: '' }))
  await worker.deactivate()
})

test('Connect pressed again with the same server and key logs nothing new; one timer pair stays', async () => {
  let active = 0
  main.clock.every = (ms, fn) => {
    active++
    ticks.set(ms, fn)
    return () => {
      active--
    }
  }
  const worker = await start()
  for (let i = 0; i < 3; i++) await worker.request('galaxy.connect', { url: URL, key: '' })
  const status = await worker.request('galaxy.status')
  const lines = status.log.map((e) => `${e.message}${e.count > 1 ? ` ×${e.count}` : ''}`)
  assert.deepEqual(
    lines.filter((l) => l.startsWith('syncing to') || l.startsWith('connected as')),
    ['connected as tom', `syncing to ${URL}`]
  )
  // Each restart stops the old scan and inbox timers before starting new ones.
  assert.equal(active, 2)
  await worker.deactivate()
  assert.equal(active, 0)
})

test('deactivating stops the timer', async () => {
  let stopped = 0
  main.clock.every = (ms, fn) => {
    timers++
    ticks.set(ms, fn)
    return () => {
      stopped++
    }
  }
  const worker = await start()
  assert.equal(timers, 2)
  await worker.deactivate()
  assert.equal(stopped, 2)
})

test('connect answers the owner from /api/me, before any task is synced', async () => {
  await rm(join(worktree, TASK_DIR), { recursive: true })
  const worker = await start(host({ galaxySync: true }, {}, {}))
  const status = await worker.request('galaxy.connect', { url: URL, key: 'rpi_live_new' })
  assert.equal(status.owner, 'tom')
  assert.deepEqual(sent, [])
  assert.equal(gets[0], '/api/me')
  await worker.deactivate()
})

// ---------- agent working ----------

const working = (at: number) => ({
  ...done(at),
  state: 'working' as const,
  mainAgent: { state: 'working' as const, stateStartedAt: at }
})

test('an agent working in the worktree is sent at once as working, and done clears it', async () => {
  const worker = await start()
  assert.equal(lastState().working, false)

  // The event rescans the worktree now, not at the next 15 s round.
  agents = [{ state: 'working' }]
  const before = taskPuts().length
  await worker.emit('agent.status.changed', working(Date.now()))
  await galaxy.idle()
  assert.equal(taskPuts().length, before + 1)
  assert.equal(lastState().working, true)
  // RPI Runner launched nothing here, so it cannot say which phase.
  assert.equal(lastState().workingOn, null)

  // A repeat of the same state sends nothing.
  await worker.emit('agent.status.changed', working(Date.now() + 10))
  await galaxy.idle()
  assert.equal(taskPuts().length, before + 1)

  agents = [{ state: 'done' }]
  await worker.emit('agent.status.changed', done(Date.now() + 1000))
  await galaxy.idle()
  assert.equal(lastState().working, false)
  await worker.deactivate()
})

test('working on: the phase RPI Runner launched last in the task directory', async () => {
  agents = [{ state: 'working' }]
  const t = Date.now() - 60_000
  const worker = await start(
    host(ON, { [`workspace:${worktree}`]: { workflowId: 'rpi', launched: { [TASK_DIR]: { 'research-questions': t, research: t + 1000 } } } })
  )
  assert.equal(lastState().working, true)
  assert.equal(lastState().workingOn, 'research')
  agents = []
  await round()
  assert.equal(lastState().workingOn, null)
  await worker.deactivate()
})

test('the scan finds an agent working without any event, and agents.list failing reads as not working', async () => {
  agents = [{ state: 'working' }]
  const worker = await start()
  assert.equal(lastState().working, true)
  agentsFail = true
  await round()
  assert.equal(lastState().working, false)
  await worker.deactivate()
})

// ---------- result links ----------

const PR_URL = 'https://github.com/acme/shop/pull/7'

/** A worktree whose outline is written and whose PR phase RPI Runner has started. */
async function prStarted() {
  await doc('05-structure-outline-x.md')
  const t = Date.now() - 60_000
  return host(ON, { [`workspace:${worktree}`]: { workflowId: 'rpi', launched: { [TASK_DIR]: { implement: t, pr: t } } } })
}

test('before the PR phase starts, gh is not asked and there is no result', async () => {
  gh = () => JSON.stringify({ url: PR_URL })
  const worker = await start()
  await round()
  assert.deepEqual(ghCalls, [])
  assert.equal(lastState().result, null)
  await worker.deactivate()
})

test('once the PR phase started, gh names the pull request and the task links it', async () => {
  gh = () => `${JSON.stringify({ url: PR_URL })}\n`
  const worker = await start(await prStarted())
  assert.deepEqual(ghCalls, [{ args: ['pr', 'view', '--json', 'url'], cwd: worktree }])
  assert.deepEqual(lastState().result, { kind: 'pr', url: PR_URL })

  // Known now: gh is not asked again, and nothing is sent again.
  const before = sent.length
  await round()
  assert.equal(ghCalls.length, 1)
  assert.equal(sent.length, before)
  // An orca CLI call is not a launch.
  assert.deepEqual(launches, [])
  await worker.deactivate()
})

test('a failing gh leaves the result empty and is asked again only after PR_RETRY_MS', async () => {
  let now = Date.now()
  main.clock.now = () => now
  const worker = await start(await prStarted())
  assert.equal(ghCalls.length, 1)
  assert.equal(lastState().result, null)

  // The next scans within two minutes do not ask again.
  await round()
  now += galaxy.PR_RETRY_MS - 1
  await round()
  assert.equal(ghCalls.length, 1)

  // gh present, but no PR for the branch yet.
  gh = () => {
    throw new Error('no pull requests found for branch "feature/x"')
  }
  now += 1
  await round()
  assert.equal(ghCalls.length, 2)
  assert.equal(lastState().result, null)

  gh = () => JSON.stringify({ url: PR_URL })
  now += galaxy.PR_RETRY_MS
  await round()
  assert.equal(ghCalls.length, 3)
  assert.deepEqual(lastState().result, { kind: 'pr', url: PR_URL })
  await worker.deactivate()
})

test('the PR Orca linked to the worktree is the result, without asking gh', async () => {
  orcaTrees = [
    { path: checkout, projectId: 'github:acme/shop', linkedPR: null },
    { path: `${worktree}/`, projectId: 'github:acme/shop', linkedPR: 285 }
  ]
  gh = () => JSON.stringify({ url: 'https://github.com/acme/shop/pull/1' })
  const worker = await start(await prStarted())
  assert.deepEqual(lastState().result, { kind: 'pr', url: 'https://github.com/acme/shop/pull/285' })
  assert.deepEqual(ghCalls, [])
  // Known now: neither is asked again.
  await round()
  assert.equal(orcaListCalls, 1)
  await worker.deactivate()
})

test('no PR linked in Orca: gh is asked instead', async () => {
  orcaTrees = [{ path: worktree, projectId: 'github:acme/shop', linkedPR: null }]
  gh = () => JSON.stringify({ url: PR_URL })
  const worker = await start(await prStarted())
  assert.equal(orcaListCalls, 1)
  assert.equal(ghCalls.length, 1)
  assert.deepEqual(lastState().result, { kind: 'pr', url: PR_URL })
  await worker.deactivate()
})

test('linkedPrUrl builds GitHub links only', () => {
  assert.equal(galaxy.linkedPrUrl('github:ritense/ritense-net', 285), 'https://github.com/ritense/ritense-net/pull/285')
  assert.equal(galaxy.linkedPrUrl('gitlab:acme/shop', 3), null)
  assert.equal(galaxy.linkedPrUrl('github:acme/shop', null), null)
  assert.equal(galaxy.linkedPrUrl('github:acme/shop', 0), null)
  assert.equal(galaxy.linkedPrUrl('github:../x', 3), null)
  assert.equal(galaxy.linkedPrUrl(undefined, 3), null)
})

test('the task carries the worktree origin, its login stripped', async () => {
  gitOrigin = 'https://bot:secret@github.com/acme/shop.git'
  const worker = await start()
  assert.equal((JSON.parse(taskPuts()[0].body ?? 'null') as TaskState).remote, 'https://github.com/acme/shop.git')
  assert.ok(!taskPuts()[0].body?.includes('secret'))
  assert.deepEqual(gitCalls, [{ args: ['remote', 'get-url', 'origin'], cwd: worktree }])
  await worker.deactivate()
})

test('without an origin the task carries remote null; once git names one, the next scan sends it', async () => {
  const worker = await start()
  assert.equal(lastState().remote, null)
  assert.equal(lastState().project, 'shop')
  sent = []
  gitOrigin = 'git@github.com:Acme/Shop.git'
  await round()
  assert.equal(taskPuts().length, 1)
  assert.equal(lastState().remote, 'git@github.com:Acme/Shop.git')
  await worker.deactivate()
})

test('two scans of one worktree run git once', async () => {
  gitOrigin = 'git@github.com:acme/shop.git'
  const worker = await start()
  sent = []
  await round()
  assert.equal(gitCalls.length, 1)
  assert.deepEqual(sent, [])
  await worker.deactivate()
})

test('withoutLogin strips user and token from URLs, and keeps the scp form', () => {
  assert.equal(galaxy.withoutLogin('https://u:t@host/a/b'), 'https://host/a/b')
  assert.equal(galaxy.withoutLogin('https://u@host/a/b'), 'https://host/a/b')
  assert.equal(galaxy.withoutLogin('https://u:p@ss@host/a/b'), 'https://host/a/b')
  assert.equal(galaxy.withoutLogin('ssh://git@host:22/a/b'), 'ssh://host:22/a/b')
  assert.equal(galaxy.withoutLogin('git@host:a/b'), 'git@host:a/b')
  assert.equal(galaxy.withoutLogin('https://github.com/a/b.git'), 'https://github.com/a/b.git')
  assert.equal(galaxy.withoutLogin('https://github.com/a/b@v1'), 'https://github.com/a/b@v1')
})

/** An EGM task whose design doc is written. */
async function egmDesign(): Promise<void> {
  await rm(join(worktree, TASK_DIR), { recursive: true })
  await mkdir(join(worktree, TASK_DIR), { recursive: true })
  await doc('concepts_brief.md')
  await doc('design_draft.md')
  await mkdir(join(worktree, 'docs/designs'), { recursive: true })
  await writeFile(join(worktree, 'docs/designs/feature-x.md'), '# Design\n')
}

test('an EGM design doc is sent, but is no result before implement starts', async () => {
  await egmDesign()
  const worker = await start()
  assert.ok(docPuts().includes('feature-x.md'))
  assert.equal(lastState().workflow, 'egm')
  assert.ok(lastState().docs.includes('feature-x.md'))
  assert.equal(lastState().result, null)
  await worker.deactivate()
})

test('once EGM implement started, the design doc is the result, linked on the galaxy', async () => {
  await egmDesign()
  const t = Date.now() - 60_000
  const worker = await start(host(ON, { [`workspace:${worktree}`]: { workflowId: 'egm', launched: { [TASK_DIR]: { 'egm-implement': t } } } }))
  const id = taskPuts()[0].path.split('/').pop()!
  assert.deepEqual(lastState().result, { kind: 'doc', url: `${URL}/#/tasks/${id}/docs/feature-x.md` })
  // gh is asked only once the PR phase started.
  assert.deepEqual(ghCalls, [])
  await worker.deactivate()
})

test('in EGM a found PR wins over the design doc', async () => {
  await egmDesign()
  gh = () => JSON.stringify({ url: PR_URL })
  const t = Date.now() - 60_000
  const worker = await start(
    host(ON, { [`workspace:${worktree}`]: { workflowId: 'egm', launched: { [TASK_DIR]: { 'egm-implement': t, pr: t } } } })
  )
  assert.deepEqual(lastState().result, { kind: 'pr', url: PR_URL })
  await worker.deactivate()
})

// ---------- reviews ----------

const PRD = '04-prd-x.md'
const PRD_TEXT = '# PRD\n\n## Problem\n\nA team runs agents\nin many worktrees.\n'

function comment(id: string, paragraphLine: number, text: string, quote: string | null = null): Comment {
  return { id, doc: PRD, paragraphLine, text, author: 'lead', createdAt: '2026-12-21T10:00:00.000Z', state: 'sent', removed: false, quote }
}

/** A worktree whose PRD is ready, with a review of it in the inbox. */
async function readyWithReview() {
  await doc('03-research-x.md')
  await doc(PRD, PRD_TEXT)
  const worker = await start()
  await worker.emit('agent.status.changed', done(Date.now() + 1000))
  await galaxy.idle()
  assert.equal(lastState().ready, true)
  const taskId = taskPuts()[0].path.split('/').pop()!
  inbox = [
    {
      id: 'r1',
      taskId,
      doc: PRD,
      createdAt: '2026-12-21T10:01:00.000Z',
      comments: [comment('c1', 5, 'Say who the lead is.'), comment('c2', 3, 'Rename this section.')]
    }
  ]
  return { worker, taskId }
}

const REVIEW_FILE = `${TASK_DIR}/reviews/04-prd-x-r1.md`
const prompts = () => launches.map((args) => args[args.indexOf('--prompt') + 1])

test('an inbox review is written to the task, launched once with the iterate prompt, and marked delivered', async () => {
  const { worker, taskId } = await readyWithReview()
  sent = []
  await poll()

  const file = await readFile(join(worktree, REVIEW_FILE), 'utf8')
  assert.match(file, /^# Review of 04-prd-x\.md/)
  assert.match(file, /## 1\. Line 5\n\n> A team runs agents\n> in many worktrees\.\n\nSay who the lead is\./)
  assert.match(file, /## 2\. Line 3\n\n> ## Problem\n\nRename this section\./)

  assert.deepEqual(prompts(), [`/rpi iterate the PRD ${TASK_DIR}; apply the review in ${REVIEW_FILE}`])
  assert.ok(launches[0].includes(`path:${worktree}`))
  assert.deepEqual(marks, [{ taskId, marker: 'delivered', ids: ['c1', 'c2'] }])
  // The planet turns grey while the agent revises, working on the PRD from the launch on.
  assert.equal(lastState().ready, false)
  assert.equal(lastState().working, true)
  assert.equal(lastState().workingOn, 'prd')

  // Delivered: the inbox no longer lists it, and nothing launches again.
  await poll()
  await round()
  assert.equal(launches.length, 1)
  assert.equal(lastState().ready, false)
  // The review file never syncs back.
  assert.ok(!docPuts().some((name) => name.includes('r1')))
  await worker.deactivate()
})

test('a comment with a quote is quoted verbatim, whatever the local file holds at its line; one without falls back to the file', async () => {
  const { worker } = await readyWithReview()
  inbox[0].comments = [comment('c1', 5, 'Say who the lead is.', '- Only this item.\n  and its second line'), comment('c2', 3, 'Rename this section.')]
  await poll()

  const file = await readFile(join(worktree, REVIEW_FILE), 'utf8')
  assert.match(file, /## 1\. Line 5\n\n> - Only this item\.\n>   and its second line\n\nSay who the lead is\./)
  assert.ok(!file.includes('A team runs agents'))
  assert.match(file, /## 2\. Line 3\n\n> ## Problem\n\nRename this section\./)
  await worker.deactivate()
})

test('done with the document changed: the revision is sent, then the comments resolved and the task ready', async () => {
  const { worker, taskId } = await readyWithReview()
  await poll()
  sent = []
  await doc(PRD, `${PRD_TEXT}\nThe lead reviews.\n`)
  await worker.emit('agent.status.changed', done(Date.now() + 2000))
  await galaxy.idle()

  assert.deepEqual(docPuts(), [PRD])
  assert.deepEqual(marks.at(-1), { taskId, marker: 'resolved', ids: ['c1', 'c2'] })
  const resolvedAt = sent.findIndex((s) => s.path.endsWith('/comments/resolved'))
  assert.ok(sent.findIndex((s) => s.path.endsWith(`/docs/${PRD}`)) < resolvedAt)
  assert.equal(lastState().ready, true)
  const left = Object.keys(worker.host.data().storage).filter((k) => k.startsWith('galaxy:review:'))
  assert.deepEqual(left, [])
  await worker.deactivate()
})

test('a done event is matched by its workspaceListId when its workspaceId differs', async () => {
  const { worker, taskId } = await readyWithReview()
  await poll()
  await doc(PRD, `${PRD_TEXT}\nThe lead reviews.\n`)
  // The pane's workspaceId is not the id workspace.list gives the worktree.
  await worker.emit('agent.status.changed', { ...done(Date.now() + 2000), workspaceId: 'pane-ws', workspaceListId: 'ws-1' })
  await galaxy.idle()

  assert.deepEqual(marks.at(-1), { taskId, marker: 'resolved', ids: ['c1', 'c2'] })
  assert.equal(lastState().ready, true)
  await worker.deactivate()
})

test('done with the document unchanged: the comments stay delivered', async () => {
  const { worker } = await readyWithReview()
  await poll()
  await worker.emit('agent.status.changed', done(Date.now() + 2000))
  await galaxy.idle()
  assert.deepEqual(
    marks.map((m) => m.marker),
    ['delivered']
  )
  await worker.deactivate()
})

test('a working agent in the worktree delays the launch until it is done', async () => {
  const { worker } = await readyWithReview()
  agents = [{ state: 'working' }]
  await poll()
  // Written already, but not launched and not delivered.
  await access(join(worktree, REVIEW_FILE))
  assert.equal(launches.length, 0)
  assert.equal(marks.length, 0)

  agents = [{ state: 'done' }]
  await poll()
  assert.equal(launches.length, 1)
  assert.deepEqual(
    marks.map((m) => m.marker),
    ['delivered']
  )
  await worker.deactivate()
})

test('two reviews for one worktree: the second waits until the first chat is done', async () => {
  const { worker, taskId } = await readyWithReview()
  inbox.push({ id: 'r2', taskId, doc: PRD, createdAt: '2026-12-21T10:02:00.000Z', comments: [comment('c3', 1, 'Shorter title.')] })
  await poll()
  // Both written, one launched: a second chat would revise the same document at the same time.
  await access(join(worktree, `${TASK_DIR}/reviews/04-prd-x-r2.md`))
  assert.deepEqual(prompts(), [`/rpi iterate the PRD ${TASK_DIR}; apply the review in ${REVIEW_FILE}`])
  await poll()
  assert.equal(launches.length, 1)

  // The first chat finishes: only its comments resolve; the next poll launches the second.
  await doc(PRD, `${PRD_TEXT}\nThe lead reviews.\n`)
  await worker.emit('agent.status.changed', done(Date.now() + 2000))
  await galaxy.idle()
  assert.deepEqual(marks.filter((m) => m.marker === 'resolved'), [{ taskId, marker: 'resolved', ids: ['c1', 'c2'] }])
  await poll()
  assert.equal(launches.length, 2)
  assert.match(prompts()[1], /reviews\/04-prd-x-r2\.md$/)
  assert.ok(delivered('c3'))
  await worker.deactivate()
})

test('when agents.list fails, the review waits instead of launching', async () => {
  const { worker } = await readyWithReview()
  agentsFail = true
  await poll()
  await access(join(worktree, REVIEW_FILE))
  assert.equal(launches.length, 0)
  assert.equal(marks.length, 0)

  agentsFail = false
  await poll()
  assert.equal(launches.length, 1)
  await worker.deactivate()
})

test('a review whose id or document name is not a plain name is skipped, and nothing is written', async () => {
  const { worker } = await readyWithReview()
  const good = inbox[0]
  inbox = [
    { ...good, id: '../../../escape' },
    { ...good, id: 'r9', doc: '../../outside.md' }
  ]
  await poll()
  assert.deepEqual(launches, [])
  assert.deepEqual(marks, [])
  await assert.rejects(access(join(worktree, TASK_DIR, 'reviews')))
  await assert.rejects(access(join(root, 'escape.md')))
  await worker.deactivate()
})

test('a review of a task this machine does not sync is left alone', async () => {
  const { worker } = await readyWithReview()
  inbox = [{ ...inbox[0], taskId: 'someone-else' }]
  await poll()
  assert.deepEqual(launches, [])
  assert.deepEqual(marks, [])
  await assert.rejects(access(join(worktree, REVIEW_FILE)))
  await worker.deactivate()
})

// ---------- Start from the galaxy ----------

/** A synced task and the phase RPI Runner's Start button offers for it now. */
async function startable() {
  await doc('03-research-x.md')
  await doc(PRD, PRD_TEXT)
  const worker = await start()
  const taskId = taskPuts()[0].path.split('/').pop()!
  const state = (await worker.request('runner.state')) as { next: { phase: string; title: string } | null }
  return { worker, taskId, next: state.next! }
}

test('Start from the galaxy launches the phase as the panel would, and answers started once', async () => {
  const { worker, taskId, next } = await startable()
  starts = [{ id: 's1', taskId, phase: next.phase, createdAt: '2026-12-22T10:00:00.000Z' }]
  await poll()
  assert.equal(launches.length, 1)
  assert.match(prompts()[0], /^\/rpi /)
  assert.ok(launches[0].includes(`path:${worktree}`))
  assert.deepEqual(startAnswers, [{ taskId, id: 's1', state: 'started' }])
  // Answered: not read again, not launched again.
  await poll()
  assert.equal(launches.length, 1)
  await worker.deactivate()
})

test('Start of a phase that is not the next one is refused with the reason, and nothing launches', async () => {
  const { worker, taskId, next } = await startable()
  starts = [{ id: 's1', taskId, phase: 'pr', createdAt: '2026-12-22T10:00:00.000Z' }]
  await poll()
  assert.deepEqual(launches, [])
  assert.equal(startAnswers.length, 1)
  assert.equal(startAnswers[0].state, 'refused')
  assert.match(startAnswers[0].reason!, new RegExp(`is not the next phase; RPI Runner offers ${next.title}`))
  await worker.deactivate()
})

test('an answer the server did not take is sent again, without a second launch', async () => {
  const { worker, taskId, next } = await startable()
  starts = [{ id: 's1', taskId, phase: next.phase, createdAt: '2026-12-22T10:00:00.000Z' }]
  answersFail = true
  await poll()
  assert.equal(launches.length, 1)
  assert.deepEqual(startAnswers, [])
  answersFail = false
  await poll()
  assert.equal(launches.length, 1)
  assert.deepEqual(startAnswers, [{ taskId, id: 's1', state: 'started' }])
  assert.deepEqual(Object.keys(worker.host.data().storage).filter((k) => k.startsWith('galaxy:start:')), [])
  await worker.deactivate()
})

test('a Start request of a task this machine does not sync is left alone', async () => {
  const { worker } = await startable()
  starts = [{ id: 's1', taskId: 'someone-else', phase: 'tdd', createdAt: '2026-12-22T10:00:00.000Z' }]
  await poll()
  assert.deepEqual(launches, [])
  assert.deepEqual(startAnswers, [])
  await worker.deactivate()
})

test('switched off: no inbox poll', async () => {
  const worker = await start(host({ galaxyUrl: URL }))
  inbox = [{ id: 'r1', taskId: 'x', doc: PRD, createdAt: '', comments: [comment('c1', 1, 'x')] }]
  await poll()
  assert.deepEqual(gets, [])
  assert.deepEqual(launches, [])
  await worker.deactivate()
})
