import { render } from 'preact'
import { act } from 'preact/test-utils'
import { Vector3 } from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  BAY,
  currentStar,
  ellipseRoute,
  flightProgress,
  INTRO,
  INTRO_SECONDS,
  introAt,
  MIN_ASPECT,
  MIN_SEMI_AXIS,
  ORBIT_HEIGHT,
  RUN_SECONDS,
  SEAT,
  SPEED,
} from '../src/scene/flyby'
import { flyby, flybyStatus, setGalaxy } from '../src/state'
import { App } from '../src/ui/App'
import { reset, task } from './fixtures'

const v = (x: number, y: number, z: number) => new Vector3(x, y, z)

describe('flyby orbit', () => {
  const stars = [v(400, 0, 50), v(-350, 0, 120), v(100, 0, 380), v(-60, 0, -300), v(250, 0, -200)]

  /** The sharpest turn along the route: the largest heading change per unit of distance flown. */
  function sharpest(route: NonNullable<ReturnType<typeof ellipseRoute>>): number {
    const steps = 600
    const length = route.curve.getLength()
    let worst = 0
    for (let k = 1; k < steps - 1; k++) {
      const a = route.curve.getTangentAt((k - 1) / steps)
      const b = route.curve.getTangentAt((k + 1) / steps)
      worst = Math.max(worst, a.angleTo(b) / ((2 * length) / steps))
    }
    return worst
  }

  it('is an ellipse with no sharp bends: its tightest turn stays wide', () => {
    const route = ellipseRoute(stars)!
    // Curvature at most that of a circle of radius MIN_ASPECT² × MIN_SEMI_AXIS (an ellipse's tightest bend is b²/a).
    expect(1 / sharpest(route)).toBeGreaterThan(MIN_ASPECT * MIN_ASPECT * MIN_SEMI_AXIS * 0.9)
    // Flat, above the disc.
    for (const u of [0, 0.3, 0.7, 1]) expect(route.curve.getPointAt(u).y).toBeCloseTo(ORBIT_HEIGHT, 5)
  })

  it('visits every star once, in order round the orbit, ending beside the last', () => {
    const route = ellipseRoute(stars)!
    expect([...route.order].sort()).toEqual([0, 1, 2, 3, 4])
    expect([...route.passes].sort((a, b) => a - b)).toEqual(route.passes)
    expect(route.passes.at(-1)).toBe(1)
    // Each star is nearest the orbit near its pass point.
    route.order.forEach((star, k) => {
      const pass = route.curve.getPointAt(route.passes[k]!)
      const nearest = Math.min(...Array.from({ length: 200 }, (_, i) => route.curve.getPointAt(i / 199).distanceTo(stars[star]!)))
      expect(pass.distanceTo(stars[star]!)).toBeLessThan(nearest + 120)
    })
  })

  it('starts in the widest gap between stars, heading along the orbit', () => {
    const route = ellipseRoute(stars)!
    expect(route.curve.getPointAt(0).distanceTo(route.start)).toBeLessThan(1e-6)
    expect(route.curve.getTangentAt(0).angleTo(route.heading)).toBeLessThan(0.05)
    // Far from every star at the start.
    expect(Math.min(...stars.map((p) => p.distanceTo(route.start)))).toBeGreaterThan(150)
  })

  it('a lone star is circled; no stars is no route', () => {
    const route = ellipseRoute([v(100, 0, 0)])!
    expect(route.order).toEqual([0])
    expect(route.curve.getPointAt(0.5).distanceTo(v(100, ORBIT_HEIGHT, 0))).toBeCloseTo(MIN_SEMI_AXIS, 0)
    expect(ellipseRoute([])).toBeNull()
  })

  it('flies at one constant speed: the duration is the length over SPEED, and progress is linear', () => {
    const route = ellipseRoute(stars)!
    expect(route.duration).toBeCloseTo(route.curve.getLength() / SPEED, 2)
    const at = (sec: number) => route.curve.getPointAt(flightProgress(sec, route.duration))
    expect(at(1).distanceTo(at(2))).toBeCloseTo(SPEED, -1)
    expect(at(route.duration / 2).distanceTo(at(route.duration / 2 + 1))).toBeCloseTo(SPEED, -1)
    expect(flightProgress(route.duration + 5, route.duration)).toBe(1)
  })

  it('names the star coming up', () => {
    expect(flightProgress(0, 20)).toBe(0)
    expect(flightProgress(10, 20)).toBeCloseTo(0.5, 5)
    const passes = [0.3, 0.6, 1]
    expect(currentStar(0, passes)).toBe(0)
    expect(currentStar(0.35, passes)).toBe(1)
    expect(currentStar(0.99, passes)).toBe(2)
    expect(currentStar(1, passes)).toBe(2)
  })
})

describe('carrier intro', () => {
  it('walks up to the shuttle and ends in the cockpit seat, lamps on, doors open by the countdown', () => {
    const start = introAt(0)
    expect(start.stage).toBe('boarding')
    expect(start.camera.z).toBeGreaterThan(BAY.length - 20)
    expect(start.lamps).toBe(0)
    expect(start.doors).toBe(0)
    const seated = introAt(INTRO.seated + 0.1)
    expect(seated.stage).toBe('seated')
    expect(seated.camera.distanceTo(SEAT)).toBeLessThan(0.1)
    expect(seated.lamps).toBe(1)
    expect(introAt(INTRO.launch - 2.5).countdown).toBe(3)
    expect(introAt(INTRO.launch - 0.5).countdown).toBe(1)
    expect(introAt(INTRO.launch - 0.1).doors).toBe(1)
  })

  it('launches from rest and leaves the bay at exactly SPEED, so the flight goes on without a jolt', () => {
    expect(introAt(INTRO.launch).run).toBe(0)
    const dt = 0.001
    const end = INTRO_SECONDS
    const speed = (introAt(end).run - introAt(end - dt).run) / dt
    expect(speed).toBeCloseTo(SPEED, -1)
    // Out past the doors (z < 0) by the end, and the field of view widened for the speed.
    expect(introAt(end).camera.z).toBeLessThan(0)
    expect(introAt(end).fov).toBeGreaterThan(introAt(INTRO.launch).fov)
    expect(INTRO_SECONDS).toBeCloseTo(INTRO.launch + RUN_SECONDS, 6)
  })
})

describe('flyby button', () => {
  let root: HTMLElement
  beforeEach(() => {
    reset()
    flyby.value = false
    flybyStatus.value = null
    root = document.createElement('div')
    document.body.appendChild(root)
  })
  afterEach(() => {
    render(null, root)
    root.remove()
    flyby.value = false
  })

  const button = () => root.querySelector('.flybtn') as HTMLButtonElement

  it('toggles the flyby, with the fade but no HUD or cockpit overlay', () => {
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a')] }])
    act(() => render(<App />, root))
    expect(button().textContent).toContain('Flyby')
    act(() => button().click())
    expect(flyby.value).toBe(true)
    expect(button().textContent).toContain('Stop flyby')
    act(() => {
      flybyStatus.value = { stage: 'boarding', name: 'orca-rpi-extension', index: 0, total: 2, countdown: null }
    })
    expect(root.querySelector('#flyfade')).not.toBeNull()
    expect(root.querySelector('#cockpit')).toBeNull()
    act(() => {
      flybyStatus.value = { stage: 'seated', name: 'orca-rpi-extension', index: 0, total: 2, countdown: 2 }
    })
    expect(root.querySelector('#cockpit')).toBeNull()
    // No text HUD: the view speaks for itself.
    expect(root.querySelector('#flyhud')).toBeNull()
    act(() => {
      flybyStatus.value = { stage: 'flying', name: 'orca-rpi-extension', index: 0, total: 2, countdown: null }
    })
    act(() => {
      flybyStatus.value = { stage: 'flying', name: 'zgw', index: 1, total: 2, countdown: null }
    })
    act(() => button().click())
    expect(flyby.value).toBe(false)
  })

  it('is disabled without stars', () => {
    act(() => render(<App />, root))
    expect(button().disabled).toBe(true)
  })
})
