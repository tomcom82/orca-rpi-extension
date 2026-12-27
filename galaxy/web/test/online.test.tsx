import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { person } from '../src/people'
import { applyEvent, online, setGalaxy } from '../src/state'
import { App } from '../src/ui/App'
import { reset, task } from './fixtures'

let root: HTMLElement

beforeEach(() => {
  reset()
  localStorage.clear()
  root = document.createElement('div')
  document.body.appendChild(root)
})

afterEach(() => {
  render(null, root)
  root.remove()
  localStorage.clear()
})

const here = (...names: string[]) =>
  act(() =>
    applyEvent({ type: 'presence.changed', people: names.map((name) => ({ name, website: true, runner: false })) }),
  )
const chips = () => [...root.querySelectorAll('.online .chip')].map((c) => c.textContent)

describe('who else is connected', () => {
  it('shows a chip with ◉ for each other person with the website open, none for me', () => {
    act(() => render(<App />, root))
    expect(root.querySelector('.online')).toBeNull()

    act(() =>
      applyEvent({
        type: 'presence.changed',
        people: [
          { name: 'alice', website: true, runner: false },
          { name: 'tom', website: true, runner: false },
        ],
      }),
    )
    expect(chips()).toEqual(['alice◉'])
    expect(root.querySelector('.online .chip .m')?.textContent).toBe('◉')
    expect(root.querySelector('.online')?.getAttribute('aria-label')).toBe('Also connected')
    // Between the Docs link and your own name; the narrow screen's count goes there too.
    expect(root.querySelector('a[href="/docs/"] + .online + .online-count + .me')).not.toBeNull()

    // Only me left: no chips at all.
    act(() => applyEvent({ type: 'presence.changed', people: [{ name: 'tom', website: true, runner: false }] }))
    expect(root.querySelector('.online')).toBeNull()
  })

  it('marks each chip ◉, ⟳ or both, per how the person is connected', () => {
    act(() => render(<App />, root))
    act(() =>
      applyEvent({
        type: 'presence.changed',
        people: [
          { name: 'alice', website: true, runner: true },
          { name: 'bram', website: false, runner: true },
          { name: 'chen', website: true, runner: false },
        ],
      }),
    )
    const marks = [...root.querySelectorAll('.online .chip .m')].map((m) => m.textContent)
    expect(marks).toEqual(['◉⟳', '⟳', '◉'])
    const titles = [...root.querySelectorAll('.online .chip')].map((c) => c.getAttribute('title'))
    expect(titles).toEqual(['alice: website open, RPI Runner syncing', 'bram: RPI Runner syncing', 'chen: website open'])
  })

  it('starts each test with nobody connected', () => {
    online.value = [{ name: 'alice', website: true, runner: false }]
    reset()
    expect(online.value).toEqual([])
  })

  it('shows the first three as chips and folds the rest into +N, naming them on hover', () => {
    act(() => render(<App />, root))
    here('alice', 'bram', 'chen', 'dirk', 'eva', 'tom')
    expect([...root.querySelectorAll('.online .chip')].map((c) => c.firstChild?.textContent)).toEqual(['alice', 'bram', 'chen'])
    const more = root.querySelector('.online .more')
    expect(more?.textContent).toBe('+2')
    expect(more?.getAttribute('title')).toBe('dirk, eva')
    // The narrow screen's count: everyone else, named on hover.
    const count = root.querySelector('.online-count')
    expect(count?.textContent).toBe('5')
    expect(count?.getAttribute('title')).toBe('alice, bram, chen, dirk, eva')
  })

  it('shows no +N with three or fewer', () => {
    act(() => render(<App />, root))
    here('alice', 'bram', 'chen')
    expect(root.querySelectorAll('.online .chip')).toHaveLength(3)
    expect(root.querySelector('.online .more')).toBeNull()
  })

  it('picks the person in the filter when their chip is clicked, and remembers it', () => {
    // alice owns no open task: the filter still lists her once chosen.
    setGalaxy([{ name: 'orca', tasks: [task('a', { project: 'orca', owner: 'tom' })] }])
    act(() => render(<App />, root))
    here('alice')
    act(() => (root.querySelector('.online .chip') as HTMLButtonElement).click())
    expect(person.value).toBe('alice')
    expect(localStorage.getItem('galaxy.person')).toBe('alice')
    expect((root.querySelector('select.people') as HTMLSelectElement).value).toBe('alice')
  })
})
