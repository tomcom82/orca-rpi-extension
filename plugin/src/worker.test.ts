// Runs src/worker.ts's activate(orca) over a mock host, against a workspace folder on disk and a
// stand-in for the `orca` CLI.
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const EVENTS = ['workspace.changed', 'agent.status.changed']
let root = ''
let launches: string[][] = []
let answer = JSON.stringify({ ok: true })
/** The poll timer's callback, how often it was stopped, and how far tests moved the clock. */
let tick: () => unknown = () => {}
let stops = 0
let later = 0

beforeEach(async () => {
  tick = () => {}
  stops = 0
  later = 0
  main.clock.now = () => Date.now() + later
  main.clock.every = (_ms, fn) => {
    tick = fn
    return () => {
      stops++
    }
  }
  root = await mkdtemp(join(tmpdir(), 'rpi-runner-'))
  await mkdir(join(root, '.agents/artifacts/feature-retries'), { recursive: true })
  await doc('01-request-retries.md')
  await doc('02-research-questions-retries.md')
  launches = []
  answer = JSON.stringify({ ok: true })
  main.cli.run = async (_file, args) => {
    launches.push(args)
    return answer
  }
})

afterEach(() => rm(root, { recursive: true, force: true }))

const doc = (name: string) => writeFile(join(root, '.agents/artifacts/feature-retries', name), '# doc\n')

function host() {
  return mockHost({
    results: {
      'workspace.readContext': { branch: 'feature/retries', displayName: 'Retries', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-1', kind: 'worktree', name: 'Retries', path: root, branch: 'refs/heads/feature/retries', hostId: 'local' }
        ],
        truncated: false
      }
    }
  })
}

const promptOf = (args: string[]) => args[args.indexOf('--prompt') + 1]

test('finds the task directory and the next phase', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  const state = await worker.request('runner.state')
  assert.equal(state.taskDir, '.agents/artifacts/feature-retries')
  assert.equal(state.next?.phase, 'research')
  assert.equal(
    state.next?.prompt,
    '/rpi research .agents/artifacts/feature-retries; flow: design discussion then outline then implement'
  )
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('also finds older HumanLayer task directories', async () => {
  await rm(join(root, '.agents/artifacts/feature-retries'), { recursive: true })
  await mkdir(join(root, '.agents/artifacts/newer'), { recursive: true })
  await mkdir(join(root, '.humanlayer/tasks/feature-retries'), { recursive: true })
  await mkdir(join(root, '.humanlayer/tasks/other'), { recursive: true })
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  const state = await worker.request('runner.state')
  assert.equal(state.taskDir, '.humanlayer/tasks/feature-retries')
  assert.equal(state.taskDirs.length, 3)
  await worker.deactivate()
})

test('starts the next phase as a chat in the workspace', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { workflowId: 'prd' })
  const { started, state } = await worker.request('runner.start', {})
  assert.equal(started, 'Research')
  assert.equal(launches.length, 1)
  const args = launches[0]
  assert.deepEqual(args.slice(0, 6), ['agent', 'launch', '--agent', 'claude', '--worktree', `path:${root}`])
  assert.equal(args[args.indexOf('--surface') + 1], 'chat')
  assert.equal(
    promptOf(args),
    '/rpi research .agents/artifacts/feature-retries; flow: PRD then TDD then outline then implement'
  )
  assert.ok(state.phases.find((p) => p.id === 'research')?.launchedAt)
  assert.deepEqual(
    state.phases.map((p) => p.id),
    ['research-questions', 'research', 'prd', 'tdd', 'structure-outline', 'implement', 'pr']
  )
  await worker.deactivate()
})

test('Oneshot implements from the task, then opens the PR', async () => {
  await rm(join(root, '.agents/artifacts'), { recursive: true })
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { workflowId: 'oneshot' })
  await worker.request('runner.start', { task: 'Fix the typo in the README' })
  assert.equal(promptOf(launches[0]), '/rpi implement\n\nFix the typo in the README')
  const { state } = await worker.request('runner.start', {})
  assert.equal(promptOf(launches[1]), '/describe-pr')
  assert.equal(state.next, null)
  await worker.deactivate()
})

test('a failed launch reports the CLI error and offers the phase again', async () => {
  answer = JSON.stringify({ ok: false, error: { message: 'runtime not reachable' } })
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await assert.rejects(worker.request('runner.start', {}), /runtime not reachable/)
  const state = await worker.request('runner.state')
  assert.equal(state.phases.find((p) => p.id === 'research')?.launchedAt, undefined)
  await worker.deactivate()
})

test('auto-advance moves on after research but waits on a design document', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.request('runner.start', {})
  assert.equal(launches.length, 1)

  // The research chat finishes before writing its document: nothing to do yet.
  const finished = () =>
    worker.emit('agent.status.changed', {
      workspaceId: 'ws-1',
      paneKey: 'pane-1',
      state: 'done',
      receivedAt: Date.now() + 1
    })
  await finished()
  assert.equal(launches.length, 1)

  await doc('03-research-retries.md')
  await finished()
  assert.equal(launches.length, 2)
  assert.match(promptOf(launches[1]), /^\/rpi design discussion /)

  // A design discussion needs the person's sign-off, so it never advances on its own.
  await doc('04-design-discussion-retries.md')
  await finished()
  assert.equal(launches.length, 2)
  await worker.deactivate()
})

const finishedAt = (receivedAt: number) => ({
  workspaceId: 'ws-1',
  paneKey: 'pane-1',
  state: 'done' as const,
  receivedAt
})

test('a done event from before the last edit waits', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.request('runner.start', {})
  // The event comes after the launch, but the chat edits its document again afterwards.
  await doc('03-research-retries.md')
  const edited = new Date(Date.now() + 5_000)
  await utimes(join(root, '.agents/artifacts/feature-retries/03-research-retries.md'), edited, edited)
  await worker.emit('agent.status.changed', finishedAt(Date.now() + 1))
  assert.equal(launches.length, 1)
  await worker.deactivate()
})

test('two done events at once launch once', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.request('runner.start', {})
  await doc('03-research-retries.md')
  const at = Date.now() + 1
  await Promise.all([
    worker.emit('agent.status.changed', finishedAt(at)),
    worker.emit('agent.status.changed', finishedAt(at))
  ])
  assert.equal(launches.length, 2)
  await worker.deactivate()
})

test('a failed auto-launch shows a notification', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.request('runner.start', {})
  answer = JSON.stringify({ ok: false, error: { message: 'runtime not reachable' } })
  await doc('03-research-retries.md')
  await worker.emit('agent.status.changed', finishedAt(Date.now() + 1))
  assert.equal(launches.length, 2)
  const bodies = worker.host.callsOf('notifications.show').map((p) => (p as { body: string }).body)
  assert.ok(bodies.some((b) => /runtime not reachable/.test(b)), `notifications: ${bodies.join(' | ')}`)
  await worker.deactivate()
})

test('auto-advance moves on with no event once the document is quiet', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.request('runner.start', {})
  await doc('03-research-retries.md')
  later += 31_000
  await tick()
  assert.equal(launches.length, 2)
  assert.match(promptOf(launches[1]), /^\/rpi design discussion /)
  await worker.deactivate()
})

test('auto-advance waits while the document may still change', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.request('runner.start', {})
  await doc('03-research-retries.md')
  later += 10_000
  await tick()
  assert.equal(launches.length, 1)
  await worker.deactivate()
})

test('the poll timer stops at a design phase and on deactivate', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.request('runner.start', {})
  await doc('03-research-retries.md')
  later += 31_000
  await tick()
  assert.equal(launches.length, 2)
  assert.equal(stops, 1)

  // Turning auto-advance on again restarts it; deactivate stops it.
  await worker.request('runner.configure', { autoAdvance: true })
  await worker.deactivate()
  assert.equal(stops, 2)
})

test('the first phase needs a task description', async () => {
  await rm(join(root, '.agents/artifacts'), { recursive: true })
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  const state = await worker.request('runner.state')
  assert.equal(state.taskDir, null)
  assert.equal(state.next?.needsTask, true)
  await assert.rejects(worker.request('runner.start', {}), /Describe the task/)

  await worker.request('runner.start', { task: 'Retry failed jobs' })
  assert.equal(
    promptOf(launches[0]),
    '/rpi research questions; flow: design discussion then outline then implement\n\nRetry failed jobs'
  )
  await worker.deactivate()
})
