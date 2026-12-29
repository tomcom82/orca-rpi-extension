import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openPlanet, setGalaxy, view } from '../src/state'
import { App } from '../src/ui/App'
import { reset, task } from './fixtures'

let root: HTMLElement

beforeEach(() => {
  reset()
  root = document.createElement('div')
  document.body.appendChild(root)
  setGalaxy([{ name: 'orca', tasks: [task('a', { project: 'orca' })] }])
  openPlanet('a')
  act(() => render(<App />, root))
})

afterEach(() => {
  render(null, root)
  root.remove()
})

const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))

describe('the phase pie', () => {
  it('closes back to the star system on a click beside it', () => {
    click(root.querySelector('#flat')!)
    expect(view.value).toEqual({ mode: 'system', project: 'orca' })
  })

  it('stays open on a click on a slice, the middle or the title', () => {
    for (const sel of ['path.slice', 'svg.pie circle', '.piehead h2']) {
      click(root.querySelector(sel)!)
      expect(view.value.mode).toBe('planet')
    }
  })
})
