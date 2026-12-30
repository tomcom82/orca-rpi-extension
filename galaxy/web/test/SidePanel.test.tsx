import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { me } from '../src/session'
import { applyEvent, openPlanet, reader, setGalaxy, view } from '../src/state'
import { SidePanel } from '../src/ui/SidePanel'
import { reset, task } from './fixtures'

let root: HTMLElement

beforeEach(() => {
  reset()
  root = document.createElement('div')
  document.body.appendChild(root)
})

afterEach(() => {
  render(null, root)
  root.remove()
})

const rows = () =>
  [...root.querySelectorAll('[data-project]')].map((row) => [
    row.getAttribute('data-project'),
    row.querySelector('.state')?.textContent,
  ])

describe('SidePanel', () => {
  it('counts "N worktrees · M ready" per project', () => {
    setGalaxy([
      { name: 'orca-rpi-extension', tasks: [task('a', { ready: true }), task('b'), task('c', { ready: true })] },
      { name: 'zgw', tasks: [task('z', { project: 'zgw' })] },
    ])
    act(() => render(<SidePanel />, root))
    expect(rows()).toEqual([
      ['orca-rpi-extension', '3 worktrees · 2 ready'],
      ['zgw', '1 worktree'],
    ])
  })

  it('follows SSE updates without a reload', () => {
    act(() => render(<SidePanel />, root))
    expect(root.textContent).toContain('No synced tasks yet')
    act(() => applyEvent({ type: 'task.updated', task: task('a') }))
    expect(rows()).toEqual([['orca-rpi-extension', '1 worktree']])
    act(() => applyEvent({ type: 'task.updated', task: task('a', { ready: true }) }))
    expect(rows()).toEqual([['orca-rpi-extension', '1 worktree · 1 ready']])
  })

  it('opens a system from its row', () => {
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a')] }])
    act(() => render(<SidePanel />, root))
    act(() => (root.querySelector('[data-project]') as HTMLElement).click())
    expect(view.value).toEqual({ mode: 'system', project: 'orca-rpi-extension' })
    expect(root.querySelector('[data-task="a"]')).not.toBeNull()
  })

  it('says "agent working" for a worktree whose agent works, over ready and in progress', () => {
    setGalaxy([
      {
        name: 'orca-rpi-extension',
        tasks: [task('a', { working: true }), task('b', { ready: true, working: true }), task('c', { ready: true }), task('d')],
      },
    ])
    act(() => render(<SidePanel />, root))
    act(() => (root.querySelector('[data-project]') as HTMLElement).click())
    const state = (id: string) => root.querySelector(`[data-task="${id}"] .state`)
    expect(state('a')?.textContent).toBe('agent working')
    expect(state('a')?.className).toContain('busy')
    expect(state('b')?.textContent).toBe('agent working')
    expect(state('c')?.textContent).toBe('ready for review')
    expect(state('d')?.textContent).toBe('in progress')
  })

  it('Start <next phase> asks RPI Runner to start it, then shows the request waiting', async () => {
    const posted: { url: string; body: unknown }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      posted.push({ url, body: JSON.parse(init!.body as string) })
      return new Response(JSON.stringify({ id: 's1', phase: 'tdd', createdAt: '', state: 'waiting', reason: null }), { status: 201 })
    })
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a', { workflow: 'prd', phase: 'prd', ready: true })] }])
    openPlanet('a')
    act(() => render(<SidePanel />, root))
    const button = root.querySelector('[data-start-phase]') as HTMLButtonElement
    expect(button.getAttribute('data-start-phase')).toBe('tdd')
    expect(button.textContent).toContain('Start TDD')
    await act(async () => button.click())
    expect(posted).toEqual([{ url: '/api/tasks/a/starts', body: { phase: 'tdd' } }])

    // The server's event: waiting, then RPI Runner's answer.
    act(() => applyEvent({ type: 'start.changed', taskId: 'a', start: { id: 's1', phase: 'tdd', createdAt: '', state: 'waiting', reason: null } }))
    expect(root.querySelector('[data-start="waiting"]')?.textContent).toContain('Waiting for RPI Runner to start TDD')
    expect(root.querySelector('[data-start-phase]')).toBeNull()
    act(() => applyEvent({ type: 'start.changed', taskId: 'a', start: { id: 's1', phase: 'tdd', createdAt: '', state: 'refused', reason: 'TDD is not the next phase' } }))
    expect(root.querySelector('[data-start="refused"]')?.textContent).toContain('TDD is not the next phase')
    expect(root.querySelector('[data-start-phase]')).not.toBeNull()
    vi.unstubAllGlobals()
  })

  it('only the task owner gets Start; anyone else sees who can, and still sees a waiting request', () => {
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a', { workflow: 'prd', phase: 'prd', ready: true })] }])
    openPlanet('a')
    act(() => render(<SidePanel />, root))
    expect(root.querySelector('[data-start-phase="tdd"]')).not.toBeNull()
    expect(root.querySelector('[data-start="owner-only"]')).toBeNull()

    act(() => {
      me.value = 'alice'
    })
    expect(root.querySelector('[data-start-phase]')).toBeNull()
    expect(root.querySelector('[data-start="owner-only"]')?.textContent).toBe('Only tom can start TDD.')

    act(() => applyEvent({ type: 'start.changed', taskId: 'a', start: { id: 's1', phase: 'tdd', createdAt: '', state: 'waiting', reason: null } }))
    expect(root.querySelector('[data-start="waiting"]')?.textContent).toContain('Waiting for RPI Runner to start TDD')
    expect(root.querySelector('[data-start="owner-only"]')).toBeNull()
  })

  it('no Start while an agent works, before the first phase, or after the last', () => {
    setGalaxy([
      {
        name: 'orca-rpi-extension',
        tasks: [task('a', { phase: 'prd', working: true }), task('b', { phase: null }), task('c', { workflow: 'prd', phase: 'pr' })],
      },
    ])
    for (const id of ['a', 'b', 'c']) {
      openPlanet(id)
      act(() => render(<SidePanel />, root))
      expect(root.querySelector('[data-start-phase]')).toBeNull()
    }
  })

  it('links a planet’s result in a new tab', () => {
    const url = 'http://localhost:8787/#/tasks/a/docs/task-a.md'
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a', { workflow: 'egm', result: { kind: 'doc', url } })] }])
    openPlanet('a')
    act(() => render(<SidePanel />, root))
    const link = root.querySelector('a[data-result="doc"]')!
    expect(link.getAttribute('href')).toBe(url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.textContent).toContain('design doc')
  })

  it('opens a planet’s documents in the reader, and shows its comments there', async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('/docs/') ? '# PRD\n' : '[]'))
    try {
      setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a', { phase: 'prd', ready: true, docs: ['01-request-x.md', '04-prd-x.md'] })] }])
      openPlanet('a')
      act(() => render(<SidePanel />, root))
      const docs = [...root.querySelectorAll('[data-doc]')].map((row) => row.getAttribute('data-doc'))
      expect(docs).toEqual(['04-prd-x.md', '01-request-x.md'])
      expect(root.textContent).toContain('Review 04-prd-x.md')

      act(() => (root.querySelector('[data-doc="04-prd-x.md"]') as HTMLElement).click())
      await vi.waitFor(() => expect(reader.value.text).toBe('# PRD\n'))
      act(() => {})
      expect(view.value).toEqual({ mode: 'reader', project: 'orca-rpi-extension', taskId: 'a', doc: '04-prd-x.md' })
      expect(root.querySelector('h2')?.textContent).toBe('Review 04-prd-x.md')
      expect(root.textContent).toContain('No comments yet.')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
