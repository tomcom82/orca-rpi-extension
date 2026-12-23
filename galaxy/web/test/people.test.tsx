import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ownersOf, person, setPerson, visibleOf, visibleProjects } from '../src/people'
import { projects, setGalaxy, view } from '../src/state'
import { App } from '../src/ui/App'
import { SidePanel } from '../src/ui/SidePanel'
import { reset, task } from './fixtures'

let root: HTMLElement

beforeEach(() => {
  reset()
  localStorage.clear()
  root = document.createElement('div')
  document.body.appendChild(root)
  setGalaxy([
    { name: 'orca', tasks: [task('a', { project: 'orca', owner: 'tom' }), task('b', { project: 'orca', owner: 'laurens', ready: true })] },
    { name: 'zgw', tasks: [task('z', { project: 'zgw', owner: 'laurens' })] },
  ])
})

afterEach(() => {
  render(null, root)
  root.remove()
  localStorage.clear()
})

const names = (list = visibleProjects.value) => list.map((p) => [p.name, p.tasks.map((t) => t.id)])

describe('owners', () => {
  it('lists every owner with their open tasks', () => {
    expect(ownersOf(projects.value)).toEqual([
      { name: 'laurens', tasks: 2 },
      { name: 'tom', tasks: 1 },
    ])
  })

  it('shows one person’s planets, and only the stars that have one', () => {
    expect(names(visibleOf(projects.value, null, { mode: 'galaxy' }))).toEqual([['orca', ['a', 'b']], ['zgw', ['z']]])
    expect(names(visibleOf(projects.value, 'tom', { mode: 'galaxy' }))).toEqual([['orca', ['a']]])
    // Counts follow the filter: tom's star has no ready planet.
    expect(visibleOf(projects.value, 'tom', { mode: 'galaxy' })[0]!.ready).toBe(0)
    expect(names(visibleOf(projects.value, 'nobody', { mode: 'galaxy' }))).toEqual([])
  })

  it('keeps what is open in view: the task, and a star with none of the person’s planets', () => {
    expect(names(visibleOf(projects.value, 'tom', { mode: 'planet', project: 'orca', taskId: 'b' }))).toEqual([['orca', ['a', 'b']]])
    expect(names(visibleOf(projects.value, 'tom', { mode: 'system', project: 'zgw' }))).toEqual([['orca', ['a']], ['zgw', ['z']]])
    expect(names(visibleOf(projects.value, 'tom', { mode: 'system', project: 'orca' }))).toEqual([['orca', ['a']]])
  })
})

describe('the person filter', () => {
  const select = () => root.querySelector('select.people') as HTMLSelectElement
  const choose = (value: string) =>
    act(() => {
      select().value = value
      select().dispatchEvent(new Event('change', { bubbles: true }))
    })
  const rows = () => [...root.querySelectorAll('[data-project]')].map((r) => r.getAttribute('data-project'))

  it('lists everyone and filters the galaxy list, remembering the choice', () => {
    act(() => render(<App />, root))
    expect([...select().options].map((o) => o.textContent)).toEqual(['Everyone', 'laurens (2)', 'tom (1)'])
    expect(rows()).toEqual(['orca', 'zgw'])
    // Stars carry no owner; their worktrees do.
    expect(root.querySelector('[data-project="orca"] .who')).toBeNull()

    choose('tom')
    expect(person.value).toBe('tom')
    expect(rows()).toEqual(['orca'])
    expect(localStorage.getItem('galaxy.person')).toBe('tom')

    choose('')
    expect(rows()).toEqual(['orca', 'zgw'])
    expect(localStorage.getItem('galaxy.person')).toBeNull()
  })

  it('says so when the person chosen has no open tasks, and keeps them in the list', () => {
    setPerson('ghost')
    act(() => render(<App />, root))
    expect(select().value).toBe('ghost')
    expect(root.textContent).toContain('ghost has no open tasks')
  })

  it('shows the owner of each planet in a system', () => {
    view.value = { mode: 'system', project: 'orca' }
    act(() => render(<SidePanel />, root))
    expect(root.querySelector('[data-task="b"] .who')?.textContent).toBe('laurens')
  })
})
