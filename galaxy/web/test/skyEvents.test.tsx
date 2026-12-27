import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Director, GAP } from '../src/scene/events/director'
import { MAKERS } from '../src/scene/events'
import { SKY_EVENTS, skyEventRequest, type SkyEventId } from '../src/skyEvents'
import { flyby, setGalaxy } from '../src/state'
import { App } from '../src/ui/App'
import { reset, task } from './fixtures'

/** A seeded random, so the deck and the gaps are the same every run. */
function seeded(seed = 1): () => number {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

const calm = { quiet: false, busy: false }

/** Runs the director over `seconds` in steps of `dt`; answers [time, id] of each event. */
function run(director: Director, seconds: number, situation = { view: 'galaxy' as const, ...calm }, dt = 0.5) {
  const played: [number, SkyEventId][] = []
  for (let t = 0; t <= seconds; t += dt) {
    const id = director.tick(t, situation)
    if (id) played.push([t, id])
  }
  return played
}

describe('Director', () => {
  it('plays a random event every 45 to 90 seconds', () => {
    const played = run(new Director(seeded()), 2000)
    expect(played.length).toBeGreaterThan(2000 / (GAP[0] + GAP[1]) - 1)
    const gaps = played.slice(1).map(([t], i) => t - played[i]![0])
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(GAP[0])
      expect(gap).toBeLessThanOrEqual(GAP[0] + GAP[1] + 1)
    }
  })

  it('deals every galaxy event once before any comes round again, never the same twice in a row', () => {
    const galaxy = SKY_EVENTS.filter((e) => e.view === 'galaxy').map((e) => e.id)
    const director = new Director(seeded(7))
    const ids = Array.from({ length: galaxy.length * 3 }, () => director.draw('galaxy'))
    for (let round = 0; round < 3; round++) {
      expect([...ids.slice(round * galaxy.length, (round + 1) * galaxy.length)].sort()).toEqual([...galaxy].sort())
    }
    ids.slice(1).forEach((id, i) => expect(id).not.toBe(ids[i]))
  })

  it('only deals events that fit the view', () => {
    const director = new Director(seeded(3))
    for (let i = 0; i < 12; i++) {
      const id = director.draw('system')
      expect(SKY_EVENTS.find((e) => e.id === id)!.view).toBe('system')
    }
  })

  it('plays nothing while it is quiet, off view or busy, and counts the gap again after', () => {
    for (const situation of [
      { view: 'galaxy' as const, quiet: true, busy: false },
      { view: null, quiet: false, busy: false },
      { view: 'galaxy' as const, quiet: false, busy: true },
    ]) {
      expect(run(new Director(seeded()), 600, situation as never)).toEqual([])
    }
    // Quiet for a while, then calm: nothing before a full gap has passed since it calmed.
    const director = new Director(seeded())
    for (let t = 0; t < 300; t += 0.5) director.tick(t, { view: 'galaxy', quiet: true, busy: false })
    let first: number | null = null
    for (let t = 300; t < 500 && first === null; t += 0.5) if (director.tick(t, { view: 'galaxy', ...calm })) first = t
    expect(first! - 300).toBeGreaterThanOrEqual(GAP[0])
  })

  it('has a maker for every event in the catalog', () => {
    for (const e of SKY_EVENTS) expect(typeof MAKERS[e.id]).toBe('function')
  })
})

describe('sky event menu', () => {
  let root: HTMLElement
  beforeEach(() => {
    reset()
    flyby.value = false
    skyEventRequest.value = null
    root = document.createElement('div')
    document.body.appendChild(root)
  })
  afterEach(() => {
    render(null, root)
    root.remove()
  })

  const caret = () => root.querySelector('.flybtn.caret') as HTMLButtonElement | null
  const items = () => [...root.querySelectorAll('.flymenu button')] as HTMLButtonElement[]

  it('drops down from the Flyby pill with every event, grouped by where it plays, and plays the one picked', () => {
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a')] }])
    act(() => render(<App />, root))
    expect(root.querySelector('.flymenu')).toBeNull()
    act(() => caret()!.click())
    expect([...root.querySelectorAll('.menuhead')].map((h) => h.textContent)).toEqual(['Galaxy', 'Star system'])
    expect(items().map((b) => b.textContent)).toEqual(SKY_EVENTS.map((e) => e.name))
    act(() => items().find((b) => b.textContent === 'Comet')!.click())
    expect(skyEventRequest.value?.id).toBe('comet')
    // Picking closes the menu; the flyby is untouched.
    expect(root.querySelector('.flymenu')).toBeNull()
    expect(flyby.value).toBe(false)
  })

  it('counts each request, so the same event can be played twice in a row', () => {
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a')] }])
    act(() => render(<App />, root))
    act(() => caret()!.click())
    act(() => items()[0]!.click())
    const first = skyEventRequest.value!.n
    act(() => caret()!.click())
    act(() => items()[0]!.click())
    expect(skyEventRequest.value!.n).toBe(first + 1)
  })

  it('closes on Escape or a click elsewhere', () => {
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a')] }])
    act(() => render(<App />, root))
    act(() => caret()!.click())
    act(() => {
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(root.querySelector('.flymenu')).toBeNull()
    act(() => caret()!.click())
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(root.querySelector('.flymenu')).toBeNull()
  })

  it('offers system events only when there is a star to fly to, and hides during a flyby', () => {
    act(() => render(<App />, root))
    act(() => caret()!.click())
    const byName = (name: string) => items().find((b) => b.textContent === name)!
    expect(byName('Comet').disabled).toBe(false)
    expect(byName('Solar storm').disabled).toBe(true)
    act(() => {
      flyby.value = true
    })
    expect(caret()).toBeNull()
    expect(root.querySelector('.flymenu')).toBeNull()
  })
})
