// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, hostError, mockHost, mount, test } from 'orca/testing'
import type { RunnerState } from './protocol'
import * as panel from './panel'

const STATE: RunnerState = {
  workspace: { name: 'Retries', path: '/tmp/retries' },
  workflows: [
    { id: 'rpi', name: 'RPI', description: 'Research, one combined design discussion, then an outline.' },
    { id: 'oneshot', name: 'Oneshot', description: 'A small change with a clear result.' }
  ],
  workflowId: 'rpi',
  autoAdvance: { 'research-questions': true, research: true },
  taskDirs: ['.agents/artifacts/retries'],
  taskDir: '.agents/artifacts/retries',
  task: '',
  phases: [
    { id: 'research-questions', title: 'Research questions', status: 'done', docs: ['02-research-questions-retries.md'] },
    { id: 'research', title: 'Research', status: 'next', docs: [] },
    { id: 'implement', title: 'Implement', status: 'pending', docs: [] }
  ],
  others: ['01-request-retries.md'],
  next: {
    phase: 'research',
    title: 'Research',
    prompt: '/rpi research .agents/artifacts/retries; flow: research only',
    needsTask: false
  }
}

test('draws a tab bar and shows each tab', async () => {
  const view = await mount(panel, { host: mockHost({ requests: { 'runner.state': () => STATE } }) })
  assert.ok(view.summary().some((line) => line.includes('Graph')))
  assert.ok(view.find({ text: 'Start Research' }))
  assert.equal(view.find({ label: 'Workflow' }), null)

  await view.select({ label: 'Runner' }, 'workspace')
  assert.equal(view.valueOf({ label: 'Runner' }), 'workspace')
  assert.ok(view.find({ label: 'Workflow' }))
  assert.ok(view.find({ label: 'Task directory' }))
  assert.equal(view.find({ text: 'Start Research' }), null)

  await view.select({ label: 'Runner' }, 'auto')
  assert.ok(view.find({ label: 'Research questions → Research', type: 'Switch' }))

  await view.select({ label: 'Runner' }, 'graph')
  assert.ok(view.find({ text: 'Start Research' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('starts the next phase and shows what it sent', async () => {
  const configured: unknown[] = []
  const host = mockHost({
    requests: {
      'runner.state': () => STATE,
      'runner.configure': (input) => {
        configured.push(input)
        return { ...STATE, ...input }
      },
      'runner.start': () => ({ started: 'Research', state: STATE })
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ text: '/rpi research .agents/artifacts/retries; flow: research only' }), null)
  await view.toggle({ type: 'Collapsible', label: 'Prompt' })
  assert.ok(view.find({ text: '/rpi research .agents/artifacts/retries; flow: research only' }))

  await view.press({ text: 'Start Research' })
  assert.ok(view.find({ text: 'Started Research in a new chat.' }))

  await view.select({ label: 'Runner' }, 'workspace')
  assert.ok(view.find({ text: 'Research, one combined design discussion, then an outline.' }))
  await view.select({ label: 'Workflow' }, 'oneshot')
  assert.deepEqual(configured, [{ workflowId: 'oneshot' }])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('opens a document from its link', async () => {
  const opened: unknown[] = []
  const host = mockHost({
    requests: {
      'runner.state': () => STATE,
      'runner.open': (input) => {
        opened.push(input)
        return null
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: '02-research-questions-retries.md' })
  assert.deepEqual(opened, [{ file: '02-research-questions-retries.md' }])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('lists the task files by phase, then the others', async () => {
  const opened: unknown[] = []
  const host = mockHost({
    requests: {
      'runner.state': () => STATE,
      'runner.open': (input) => {
        opened.push(input)
        return null
      }
    }
  })
  const view = await mount(panel, { host })
  await view.select({ label: 'Runner' }, 'artifacts')
  const lines = view.summary()
  const group = lines.findIndex((line) => line.includes('Research questions (1)'))
  const other = lines.findIndex((line) => line.includes('Other (1)'))
  assert.ok(group >= 0 && other > group, lines.join('\n'))
  // Research has no documents, so it gets no group.
  assert.equal(view.find({ text: /^Research \(/ }), null)

  await view.press({ text: '01-request-retries.md' })
  assert.deepEqual(opened, [{ file: '01-request-retries.md' }])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('shows why a document could not open', async () => {
  const host = mockHost({
    requests: {
      'runner.state': () => STATE,
      'runner.open': () => {
        throw hostError('action_failed', 'No Orca window is open.')
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: '02-research-questions-retries.md' })
  assert.ok(view.find({ type: 'Callout', text: /No Orca window is open\./ }))
  await view.unmount()
})

test('switches auto-advance per phase', async () => {
  const configured: unknown[] = []
  const host = mockHost({
    requests: {
      'runner.state': () => STATE,
      'runner.configure': (input) => {
        configured.push(input)
        return { ...STATE, autoAdvance: { ...STATE.autoAdvance, ...input.autoAdvance } }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.select({ label: 'Runner' }, 'auto')
  assert.ok(view.find({ label: 'Research → Implement', type: 'Switch' }))
  await view.toggle({ label: 'Research questions → Research' })
  assert.deepEqual(configured, [{ autoAdvance: { 'research-questions': false } }])
  assert.equal(view.valueOf({ label: 'Research questions → Research' }), false)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a workflow with no auto-advancing phase says so', async () => {
  const oneshot: RunnerState = { ...STATE, workflowId: 'oneshot', autoAdvance: {} }
  const view = await mount(panel, { host: mockHost({ requests: { 'runner.state': () => oneshot } }) })
  await view.select({ label: 'Runner' }, 'auto')
  assert.ok(view.find({ text: 'No phase in this workflow advances on its own.' }))
  assert.equal(view.find({ type: 'Switch' }), null)
  await view.unmount()
})

test('asks for the task before the first phase', async () => {
  const fresh: RunnerState = {
    ...STATE,
    taskDirs: [],
    taskDir: null,
    phases: STATE.phases.map((p, i) => ({ ...p, status: i === 0 ? 'next' : 'pending', docs: [] })),
    next: { phase: 'research-questions', title: 'Research questions', prompt: '/rpi research questions', needsTask: true }
  }
  let sent: unknown = null
  const host = mockHost({
    requests: {
      'runner.state': () => fresh,
      'runner.start': (input) => {
        sent = input
        return { started: 'Research questions', state: fresh }
      }
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ text: 'Start Research questions' }), null)
  await view.press({ text: 'Describe the task on the Workspace tab' })
  assert.equal(view.valueOf({ label: 'Runner' }), 'workspace')

  // An empty task box starts nothing.
  await view.submit({ label: 'Task' })
  assert.equal(sent, null)

  await view.type({ label: 'Task' }, 'Retry failed jobs')
  await view.select({ label: 'Runner' }, 'graph')
  assert.ok(view.find({ text: 'Start Research questions' }))
  await view.select({ label: 'Runner' }, 'workspace')
  assert.equal(view.valueOf({ label: 'Task' }), 'Retry failed jobs')

  await view.type({ label: 'Task' }, '', { submit: true })
  assert.deepEqual(sent, { task: 'Retry failed jobs' })
  await view.unmount()
})
