// Runs src/worker.ts's activate(orca) over a mock host, against a workspace folder on disk and a
// stand-in for the `orca` CLI.
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from 'orca'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const EVENTS = ['workspace.changed', 'agent.status.changed']
let root = ''
let launches: string[][] = []
/** The program each launch ran. */
let files: string[] = []
let answer = JSON.stringify({ ok: true })
/** The poll timer's callback, how often it was stopped, and how far tests moved the clock. */
let tick: () => unknown = () => {}
let stops = 0
let later = 0
/** The real CLI runner, before beforeEach stubs it. */
const realRun = main.cli.run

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
  // macOS with no home installs, so the lookup is the same on any machine.
  main.system.platform = () => 'darwin'
  main.system.homedir = () => root
  await mkdir(join(root, '.agents/artifacts/feature-retries'), { recursive: true })
  await doc('01-request-retries.md')
  await doc('02-research-questions-retries.md')
  launches = []
  files = []
  answer = JSON.stringify({ ok: true })
  main.cli.run = async (file, args) => {
    files.push(file)
    launches.push(args)
    return answer
  }
})

afterEach(() => rm(root, { recursive: true, force: true }))

const doc = (name: string) => writeFile(join(root, '.agents/artifacts/feature-retries', name), '# doc\n')

function host(settings: Record<string, string> = {}, storage: Record<string, JsonValue> = {}) {
  return mockHost({
    settings,
    storage,
    results: {
      'workspace.readContext': { branch: 'feature/retries', displayName: 'Retries', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-1', kind: 'worktree', name: 'Retries', path: root, branch: 'refs/heads/feature/retries', hostId: 'local' }
        ],
        truncated: false
      },
      'editor.open': { opened: true }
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
  assert.deepEqual(state.autoAdvance, { 'research-questions': true, research: true })
  assert.deepEqual(state.others, ['01-request-retries.md'])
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

test('opens a task document in an editor tab', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.open', { file: '02-research-questions-retries.md' })
  assert.deepEqual(worker.host.callsOf('editor.open'), [
    { workspaceId: 'ws-1', path: '.agents/artifacts/feature-retries/02-research-questions-retries.md' }
  ])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('opens a task file that belongs to no phase', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.open', { file: '01-request-retries.md' })
  assert.deepEqual(worker.host.callsOf('editor.open'), [
    { workspaceId: 'ws-1', path: '.agents/artifacts/feature-retries/01-request-retries.md' }
  ])
  await worker.deactivate()
})

test('refuses a file that is not a task document', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await assert.rejects(worker.request('runner.open', { file: '../secret.md' }),
    (error) => (error as { code?: string }).code === 'action_failed'
  )
  assert.deepEqual(worker.host.callsOf('editor.open'), [])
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

test('a non-JSON reply names the program and the setting', async () => {
  // GNOME's screen reader, also called `orca`, answers like this on stdout.
  answer = 'The following are not valid: agent launch\n'
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  const message = await worker.request('runner.start', {}).then(
    () => '',
    (error: Error) => error.message
  )
  assert.match(message, /did not answer like the Orca CLI \("The following are not valid/)
  assert.match(message, /orca CLI path/)
  assert.ok(message.includes(files[0]), message)
  const state = await worker.request('runner.state')
  assert.equal(state.phases.find((p) => p.id === 'research')?.launchedAt, undefined)
  await worker.deactivate()
})

test('an empty reply still points to the setting', async () => {
  answer = ''
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await assert.rejects(worker.request('runner.start', {}), /did not answer like the Orca CLI\. Set/)
  await worker.deactivate()
})

test('a missing program names it and the setting', async () => {
  main.cli.run = realRun
  const worker = await mountWorker(main, { host: host({ orcaPath: '/nope' }), events: EVENTS })
  await assert.rejects(worker.request('runner.start', {}), /\/nope was not found\. Set "orca CLI path"/)
  await worker.deactivate()
})

test('the orcaPath setting wins', async () => {
  const worker = await mountWorker(main, { host: host({ orcaPath: '/custom/orca' }), events: EVENTS })
  await worker.request('runner.start', {})
  assert.equal(files[0], '/custom/orca')
  await worker.deactivate()
})

test('Linux runs orca-ide when no install is found', async () => {
  // Bare `orca` on Linux is usually GNOME's screen reader.
  main.system.platform = () => 'linux'
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.start', {})
  assert.equal(files[0], 'orca-ide')
  await worker.deactivate()
})

test('Linux prefers ~/.local/bin/orca-ide', async () => {
  main.system.platform = () => 'linux'
  await mkdir(join(root, '.local/bin'), { recursive: true })
  await writeFile(join(root, '.local/bin/orca-ide'), '')
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.start', {})
  assert.equal(files[0], join(root, '.local/bin/orca-ide'))
  await worker.deactivate()
})

test('auto-advance moves on after research but waits on a design document', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: { research: true } })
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

test('a phase switched off waits for a press', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  const state = await worker.request('runner.configure', { autoAdvance: { research: false } })
  assert.deepEqual(state.autoAdvance, { 'research-questions': true, research: false })
  await worker.request('runner.start', {})
  await doc('03-research-retries.md')
  await worker.emit('agent.status.changed', finishedAt(Date.now() + 1))
  assert.equal(launches.length, 1)
  await worker.deactivate()
})

test('reads the single auto-advance flag saved before per-phase switches', async () => {
  const storage = { [`workspace:${root}`]: { autoAdvance: false, task: '', launched: {} } }
  const worker = await mountWorker(main, { host: host({}, storage), events: EVENTS })
  const state = await worker.request('runner.state')
  assert.deepEqual(state.autoAdvance, { 'research-questions': false, research: false })
  await worker.deactivate()
})

test('a done event from before the last edit waits', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: { research: true } })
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
  await worker.request('runner.configure', { autoAdvance: { research: true } })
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
  await worker.request('runner.configure', { autoAdvance: { research: true } })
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
  await worker.request('runner.configure', { autoAdvance: { research: true } })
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
  await worker.request('runner.configure', { autoAdvance: { research: true } })
  await worker.request('runner.start', {})
  await doc('03-research-retries.md')
  later += 10_000
  await tick()
  assert.equal(launches.length, 1)
  await worker.deactivate()
})

test('the poll timer stops at a design phase and on deactivate', async () => {
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  await worker.request('runner.configure', { autoAdvance: { research: true } })
  await worker.request('runner.start', {})
  await doc('03-research-retries.md')
  later += 31_000
  await tick()
  assert.equal(launches.length, 2)
  assert.equal(stops, 1)

  // Turning a phase on again restarts it; deactivate stops it.
  await worker.request('runner.configure', { autoAdvance: { research: true } })
  await worker.deactivate()
  assert.equal(stops, 2)
})

test('EGM runs in the task directory and finishes Draft with the design doc', async () => {
  await doc('concepts_brief.md')
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  let state = await worker.request('runner.configure', { workflowId: 'egm' })
  assert.equal(state.next?.phase, 'egm-draft')
  assert.equal(
    state.next?.prompt,
    '/egm:egm-draft .agents/artifacts/feature-retries/concepts_brief.md\n' +
      'EGM artifact directory: .agents/artifacts/feature-retries\n' +
      'Save the final design as docs/designs/feature-retries.md.'
  )
  assert.deepEqual(state.autoAdvance, {})

  await mkdir(join(root, 'docs/designs'), { recursive: true })
  await writeFile(join(root, 'docs/designs/feature-retries.md'), '# design\n')
  state = await worker.request('runner.state')
  assert.equal(state.next?.phase, 'egm-review')
  assert.deepEqual(state.phases.find((p) => p.id === 'egm-draft')?.docs, ['docs/designs/feature-retries.md'])

  await worker.request('runner.open', { file: 'docs/designs/feature-retries.md' })
  assert.deepEqual(worker.host.callsOf('editor.open'), [
    { workspaceId: 'ws-1', path: 'docs/designs/feature-retries.md' }
  ])
  await assert.rejects(worker.request('runner.open', { file: '../secret.md' }),
    (error) => (error as { code?: string }).code === 'action_failed'
  )
  assert.equal(worker.host.callsOf('editor.open').length, 1)
  await worker.deactivate()
})

test('Codex is not offered EGM, and a saved EGM choice falls back', async () => {
  const storage = { [`workspace:${root}`]: { workflowId: 'egm', autoAdvance: {}, task: '', launched: {} } }
  const worker = await mountWorker(main, { host: host({ agent: 'codex' }, storage), events: EVENTS })
  const state = await worker.request('runner.state')
  assert.deepEqual(state.workflows.map((w) => w.id), ['rpi', 'prd', 'oneshot'])
  assert.equal(state.workflowId, 'rpi')
  assert.equal(state.next?.phase, 'research')
  await worker.deactivate()
})

test('an EGM new task creates its task directory before the first launch', async () => {
  await rm(join(root, '.agents/artifacts'), { recursive: true })
  const worker = await mountWorker(main, { host: host(), events: EVENTS })
  let state = await worker.request('runner.configure', { workflowId: 'egm' })
  assert.equal(state.taskDir, null)
  assert.equal(state.next?.prompt, '/egm:egm-brainstorm\nEGM artifact directory: .agents/artifacts/feature-retries')

  const started = await worker.request('runner.start', { task: 'Retry failed jobs' })
  assert.equal(
    promptOf(launches[0]),
    '/egm:egm-brainstorm\nEGM artifact directory: .agents/artifacts/feature-retries\n\nRetry failed jobs'
  )
  assert.equal(started.state.taskDir, '.agents/artifacts/feature-retries')
  assert.ok(started.state.phases.find((p) => p.id === 'egm-brainstorm')?.launchedAt)

  await doc('concepts_brief.md')
  state = await worker.request('runner.state')
  assert.equal(state.next?.phase, 'egm-draft')
  await worker.deactivate()
})

test('an EGM new task skips a directory name already taken', async () => {
  const storage = { [`workspace:${root}`]: { workflowId: 'egm', taskDir: null, autoAdvance: {}, task: '', launched: {} } }
  const worker = await mountWorker(main, { host: host({}, storage), events: EVENTS })
  const { state } = await worker.request('runner.start', { task: 'Retry failed jobs' })
  assert.equal(state.taskDir, '.agents/artifacts/feature-retries-2')
  assert.match(promptOf(launches[0]), /EGM artifact directory: \.agents\/artifacts\/feature-retries-2\n/)
  await worker.deactivate()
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
