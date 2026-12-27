import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyEvent,
  back,
  closing,
  countLabel,
  docFromHash,
  dying,
  endClosing,
  endDying,
  openReader,
  reader,
  readerBlocks,
  setReaderText,
  openPlanet,
  openSystem,
  otherDocs,
  phaseSlices,
  projects,
  online,
  ringOf,
  setGalaxy,
  statusOf,
  taskName,
  tasks,
  view,
} from '../src/state'
import { NOW, reset, task } from './fixtures'

beforeEach(reset)

describe('applyEvent', () => {
  it('replaces who is connected on presence.changed', () => {
    const people = [
      { name: 'alice', website: true, runner: false },
      { name: 'tom', website: true, runner: false },
    ]
    applyEvent({ type: 'presence.changed', people })
    expect(online.value).toEqual(people)
    applyEvent({ type: 'presence.changed', people: [] })
    expect(online.value).toEqual([])
  })

  it('adds a task on task.updated', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    expect([...tasks.value.keys()]).toEqual(['a'])
  })

  it('updates a known task in place', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.updated', task: task('a', { phase: 'prd', ready: true }) })
    expect(tasks.value.size).toBe(1)
    expect(tasks.value.get('a')).toMatchObject({ phase: 'prd', ready: true })
  })

  it('removes a task on task.closed', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.updated', task: task('b') })
    applyEvent({ type: 'task.closed', taskId: 'a', project: 'orca-rpi-extension', closedAt: '2026-12-21T00:00:00Z' })
    expect([...tasks.value.keys()]).toEqual(['b'])
  })

  it('drops a task.updated that carries closedAt', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.updated', task: task('a', { closedAt: '2026-12-21T00:00:00Z' }) })
    expect(tasks.value.size).toBe(0)
  })

  it('leaves tasks alone on comments.changed', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    const before = tasks.value
    applyEvent({ type: 'comments.changed', taskId: 'a', doc: '04-prd-x.md' })
    expect(tasks.value).toBe(before)
  })
})

describe('projects', () => {
  it('groups open tasks by project, sorted by name, oldest task first, counting ready ones', () => {
    setGalaxy([
      {
        name: 'zgw',
        tasks: [task('z1', { project: 'zgw' })],
      },
      {
        name: 'orca-rpi-extension',
        tasks: [
          task('b', { createdAt: '2026-12-19T00:00:00Z', ready: true }),
          task('a', { createdAt: '2026-12-01T00:00:00Z' }),
        ],
      },
    ])
    expect(projects.value.map((p) => [p.name, p.tasks.map((t) => t.id), p.ready])).toEqual([
      ['orca-rpi-extension', ['a', 'b'], 1],
      ['zgw', ['z1'], 0],
    ])
    expect(countLabel(projects.value[0]!)).toBe('2 worktrees · 1 ready')
    expect(countLabel(projects.value[1]!)).toBe('1 worktree')
  })

  it('closing the last task of a project marks it dying', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.updated', task: task('b') })
    applyEvent({ type: 'task.updated', task: task('z1', { project: 'zgw' }) })

    applyEvent({ type: 'task.closed', taskId: 'a', project: 'orca-rpi-extension', closedAt: 'x' })
    expect([...closing.value.keys()]).toEqual(['a'])
    expect([...dying.value]).toEqual([])

    applyEvent({ type: 'task.updated', task: task('b', { closedAt: 'x' }) })
    expect([...closing.value.keys()]).toEqual(['a', 'b'])
    expect([...dying.value]).toEqual(['orca-rpi-extension'])
    expect(projects.value.map((p) => p.name)).toEqual(['zgw'])

    endClosing('a')
    endClosing('b')
    expect(closing.value.size).toBe(0)
    endDying('orca-rpi-extension')
    expect(dying.value.size).toBe(0)
  })

  it('brings a dying star back when a new task arrives first, and ignores unknown closes', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.closed', taskId: 'a', project: 'orca-rpi-extension', closedAt: 'x' })
    expect(dying.value.has('orca-rpi-extension')).toBe(true)
    applyEvent({ type: 'task.updated', task: task('c') })
    expect(dying.value.size).toBe(0)
    applyEvent({ type: 'task.closed', taskId: 'never-seen', project: 'orca-rpi-extension', closedAt: 'x' })
    expect([...closing.value.keys()]).toEqual(['a'])
  })

  it('drops a star with its last task', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.updated', task: task('z1', { project: 'zgw' }) })
    expect(projects.value.map((p) => p.name)).toEqual(['orca-rpi-extension', 'zgw'])
    applyEvent({ type: 'task.closed', taskId: 'z1', project: 'zgw', closedAt: '2026-12-21T00:00:00Z' })
    expect(projects.value.map((p) => p.name)).toEqual(['orca-rpi-extension'])
  })
})

describe('view', () => {
  it('steps out of a planet whose task closes, and out of a system whose star dies', () => {
    applyEvent({ type: 'task.updated', task: task('a') })
    applyEvent({ type: 'task.updated', task: task('b') })
    openPlanet('a')
    expect(view.value).toEqual({ mode: 'planet', project: 'orca-rpi-extension', taskId: 'a' })
    applyEvent({ type: 'task.closed', taskId: 'a', project: 'orca-rpi-extension', closedAt: 'x' })
    expect(view.value).toEqual({ mode: 'system', project: 'orca-rpi-extension' })
    applyEvent({ type: 'task.closed', taskId: 'b', project: 'orca-rpi-extension', closedAt: 'x' })
    expect(view.value).toEqual({ mode: 'galaxy' })
  })

  it('steps from the reader back to its planet, and out when its task closes', () => {
    applyEvent({ type: 'task.updated', task: task('a', { docs: ['04-prd-x.md'] }) })
    applyEvent({ type: 'task.updated', task: task('b') })
    openReader('a', '04-prd-x.md')
    expect(view.value).toEqual({ mode: 'reader', project: 'orca-rpi-extension', taskId: 'a', doc: '04-prd-x.md' })
    back()
    expect(view.value).toEqual({ mode: 'planet', project: 'orca-rpi-extension', taskId: 'a' })
    openReader('a', '04-prd-x.md')
    applyEvent({ type: 'task.closed', taskId: 'a', project: 'orca-rpi-extension', closedAt: 'x' })
    expect(view.value).toEqual({ mode: 'system', project: 'orca-rpi-extension' })
  })

  it('ignores a document that arrives after the reader moved on', () => {
    applyEvent({ type: 'task.updated', task: task('a', { docs: ['04-prd-x.md', '05-tdd-x.md'] }) })
    openReader('a', '04-prd-x.md')
    openReader('a', '05-tdd-x.md')
    setReaderText('a', '04-prd-x.md', '# PRD')
    expect(reader.value.text).toBeNull()
    setReaderText('a', '05-tdd-x.md', '# TDD')
    expect(readerBlocks.value.map((b) => b.text)).toEqual(['TDD'])
  })

  it('does not open a system that has no open tasks', () => {
    openSystem('nothing-here')
    expect(view.value).toEqual({ mode: 'galaxy' })
  })
})

describe('derived', () => {
  it('a working agent wins over ready and done; without one, ready, done, then in progress', () => {
    expect(statusOf({ working: true, ready: true, result: null })).toBe('busy')
    expect(statusOf({ working: true, ready: false, result: { kind: 'pr', url: 'https://x/pull/1' } })).toBe('busy')
    expect(statusOf({ ready: true, result: null })).toBe('ready')
    expect(statusOf({ working: false, ready: false, result: { kind: 'pr', url: 'https://x/pull/1' } })).toBe('done')
    expect(statusOf({ ready: false, result: null })).toBe('working')
  })

  it('puts tasks on age rings: this week, last week, older', () => {
    expect(ringOf(task('a', { createdAt: '2026-12-20T00:00:00Z' }), NOW)).toBe(0)
    expect(ringOf(task('a', { createdAt: '2026-12-10T00:00:00Z' }), NOW)).toBe(1)
    expect(ringOf(task('a', { createdAt: '2026-11-01T00:00:00Z' }), NOW)).toBe(2)
  })

  it('marks phases written up to the furthest done one, and that one ready', () => {
    const slices = phaseSlices(
      task('a', { phase: 'prd', ready: true, docs: ['01-research-questions-x.md', '03-research-x.md', '04-prd-x.md'] }),
    )
    expect(slices.map((s) => [s.id, s.state])).toEqual([
      ['research-questions', 'written'],
      ['research', 'written'],
      ['prd', 'ready'],
      ['tdd', 'missing'],
      ['structure-outline', 'missing'],
      ['implement', 'missing'],
      ['pr', 'missing'],
    ])
  })

  it('marks the slice the agent works on: the phase RPI Runner names, else the next one to write', () => {
    const base = { workflow: 'prd', phase: 'prd', docs: ['01-research-questions-x.md', '03-research-x.md', '04-prd-x.md'] }
    const on = (extra: object) => phaseSlices(task('a', { ...base, ...extra })).filter((s) => s.working).map((s) => s.id)
    // An iterate chat on the PRD: the written PRD slice, not the next one.
    expect(on({ working: true, workingOn: 'prd' })).toEqual(['prd'])
    expect(on({ working: true, workingOn: null })).toEqual(['tdd'])
    expect(on({ working: true, workingOn: 'not-a-phase' })).toEqual(['tdd'])
    expect(on({ working: false, workingOn: 'prd' })).toEqual([])
  })

  it('puts an EGM design doc on the draft slice, not under other documents', () => {
    const egm = task('a', {
      workflow: 'egm',
      phase: 'egm-draft',
      taskDir: '.agents/artifacts/feature-x',
      docs: ['concepts_brief.md', 'design_draft.md', 'feature-x.md'],
    })
    expect(phaseSlices(egm).find((s) => s.id === 'egm-draft')?.docs).toEqual(['design_draft.md', 'feature-x.md'])
    expect(otherDocs(egm)).toEqual([])
    // Outside a workflow with a design phase it is just another document.
    expect(otherDocs({ ...egm, workflow: 'prd' })).toContain('feature-x.md')
  })

  it('names a task after its first request doc, else its task directory, else its worktree', () => {
    expect(taskName(task('a', { docs: ['01-request-planet-title.md', '03-research-planet-title.md'] }))).toBe('planet title')
    expect(taskName(task('a', { docs: ['07-request-later.md', '01-request-first.md'] }))).toBe('first')
    expect(taskName(task('a', { docs: ['03-research-x.md'] }))).toBe('task-a')
    expect(taskName(task('a', { docs: [], taskDir: '' }))).toBe('wt-a')
  })

  it('reads a document link from the page hash', () => {
    expect(docFromHash('#/tasks/t-1/docs/feature-x.md')).toEqual({ taskId: 't-1', doc: 'feature-x.md' })
    expect(docFromHash('#/tasks/t%2D1/docs/a%20b.md')).toEqual({ taskId: 't-1', doc: 'a b.md' })
    expect(docFromHash('')).toBeNull()
    expect(docFromHash('#/tasks/t-1')).toBeNull()
  })
})
