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
  autoAdvance: false,
  taskDirs: ['.agents/artifacts/retries'],
  taskDir: '.agents/artifacts/retries',
  task: '',
  phases: [
    { id: 'research-questions', title: 'Research questions', status: 'done', docs: ['02-research-questions-retries.md'] },
    { id: 'research', title: 'Research', status: 'next', docs: [] },
    { id: 'implement', title: 'Implement', status: 'pending', docs: [] }
  ],
  next: {
    phase: 'research',
    title: 'Research',
    prompt: '/rpi research .agents/artifacts/retries; flow: research only',
    needsTask: false
  }
}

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
  assert.ok(view.find({ text: '/rpi research .agents/artifacts/retries; flow: research only' }))
  assert.ok(view.find({ text: 'Research, one combined design discussion, then an outline.' }))

  await view.select({ label: 'Workflow' }, 'oneshot')
  assert.deepEqual(configured, [{ workflowId: 'oneshot' }])

  await view.press({ text: 'Start Research' })
  assert.ok(view.find({ text: 'Started Research in a new chat.' }))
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
  assert.equal(view.find({ text: 'Start Research questions' })?.disabled, true)
  await view.type({ label: 'Task' }, 'Retry failed jobs')
  await view.press({ text: 'Start Research questions' })
  assert.deepEqual(sent, { task: 'Retry failed jobs' })
  await view.unmount()
})
