import { render } from 'preact'
import { act } from 'preact/test-utils'
import { Vector3 } from 'three'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  currentStar,
  ellipseRoute,
  flightProgress,
  HOLD,
  INTRO,
  INTRO_SECONDS,
  introAt,
  LABELS_SECONDS,
  LEAP,
  MIN_ASPECT,
  MIN_SEMI_AXIS,
  ORB,
  ORBIT_HEIGHT,
  OUTRO,
  OUTRO_SECONDS,
  outroAt,
  RUN_SECONDS,
  SPEED,
  starLabels,
  turn,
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

  it('ends beside the last star, which lies off to one side, heading on along the orbit', () => {
    const route = ellipseRoute(stars)!
    expect(route.curve.getPointAt(1).distanceTo(route.end)).toBeLessThan(1e-6)
    expect(route.curve.getTangentAt(1).angleTo(route.arrival)).toBeLessThan(0.05)
    expect(route.arrival.y).toBe(0)
    expect(route.arrival.length()).toBeCloseTo(1, 9)
    // The star is nearer abeam than ahead or astern: the orbit passes it, it does not fly at it.
    const toStar = stars[route.order.at(-1)!]!.clone().sub(route.end).setY(0).normalize()
    expect(Math.abs(toStar.dot(route.arrival))).toBeLessThan(0.7)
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

  it('shows the star labels only while flying: not over the orb before the flight or after it', () => {
    const duration = 20
    // The intro, and the outro.
    expect(starLabels(-3, duration)).toBe(0)
    expect(starLabels(duration + 3, duration)).toBe(0)
    // In over the first moments of the flight, out over its last, shown in full between.
    expect(starLabels(0, duration)).toBe(0)
    expect(starLabels(LABELS_SECONDS / 2, duration)).toBeCloseTo(0.5, 9)
    expect(starLabels(LABELS_SECONDS, duration)).toBe(1)
    expect(starLabels(10, duration)).toBe(1)
    expect(starLabels(duration - LABELS_SECONDS / 2, duration)).toBeCloseTo(0.5, 9)
    expect(starLabels(duration, duration)).toBe(0)
  })
})

describe('orb intro', () => {
  it('sweeps round the orb from its far side to the hold in front of the port, clear of the hull', () => {
    const start = introAt(0)
    expect(start.stage).toBe('approach')
    // Off the side the orbit bends away from, well out from the hull, looking at the orb.
    expect(start.camera.x).toBeLessThan(-ORB.radius * 2)
    expect(start.look.length()).toBe(0)
    expect(start.lights).toBe(0)
    expect(start.rings).toBe(0)
    for (let s = 0; s <= INTRO.aligned; s += 0.1) expect(introAt(s).camera.length()).toBeGreaterThan(ORB.radius * 2)
    // The hold: on the bore's axis, outside the port.
    expect([HOLD.x, HOLD.y]).toEqual([0, 0])
    expect(HOLD.z).toBeGreaterThan(ORB.radius * 2)
    const aligned = introAt(INTRO.aligned)
    expect(aligned.stage).toBe('aligned')
    expect(aligned.camera.distanceTo(HOLD)).toBeLessThan(1e-6)
  })

  it('arrives at the hold without a jump in the camera or in where it looks', () => {
    const before = introAt(INTRO.aligned - 1e-4)
    const after = introAt(INTRO.aligned)
    expect(before.camera.distanceTo(after.camera)).toBeLessThan(0.01)
    const facing = (m: ReturnType<typeof introAt>) => m.look.clone().sub(m.camera).normalize()
    expect(facing(before).angleTo(facing(after))).toBeLessThan(1e-3)
    // Straight down the bore.
    expect(facing(after).z).toBeCloseTo(-1, 6)
    // At rest again when the launch starts.
    expect(introAt(INTRO.launch - 1e-4).camera.distanceTo(HOLD)).toBeLessThan(0.01)
  })

  it('lights the hull, then the rings one after another, and builds power for the launch', () => {
    expect(introAt(1).lights).toBeGreaterThan(0)
    expect(introAt(3).lights).toBe(1)
    const [from, to] = INTRO.ringsOn
    expect(introAt(from).rings).toBe(0)
    expect(introAt((from + to) / 2).rings).toBeCloseTo(0.5, 6)
    // All on before the launch.
    expect(to).toBeLessThan(INTRO.launch)
    expect(introAt(to).rings).toBe(1)
    expect(introAt(INTRO.spool).power).toBe(0)
    expect(introAt(INTRO.launch).power).toBeCloseTo(0.5, 6)
    expect(introAt(INTRO.launch + 1).power).toBe(1)
  })

  it('launches from rest down the bore and leaves the orb at exactly SPEED, so the flight goes on without a jolt', () => {
    expect(introAt(INTRO.launch).stage).toBe('launch')
    expect(introAt(INTRO.launch).run).toBe(0)
    const dt = 0.001
    const end = INTRO_SECONDS
    const speed = (introAt(end).run - introAt(end - dt).run) / dt
    expect(speed).toBeCloseTo(SPEED, -1)
    // On the bore's axis all the way, far from its walls, looking straight ahead.
    for (let s = INTRO.launch; s <= end; s += 0.02) {
      const moment = introAt(s)
      expect(Math.hypot(moment.camera.x, moment.camera.y)).toBeLessThan(ORB.bore / 10)
      expect(moment.look.z).toBeLessThan(moment.camera.z - 100)
    }
    // Out past the far side of the hull by the end, the shake gone, the field of view widened.
    expect(introAt(end).camera.z).toBeLessThan(-ORB.radius)
    expect(Math.hypot(introAt(end).camera.x, introAt(end).camera.y)).toBeLessThan(1e-9)
    expect(introAt(end).fov).toBeGreaterThan(introAt(INTRO.launch).fov)
    expect(INTRO_SECONDS).toBeCloseTo(INTRO.launch + RUN_SECONDS, 6)
  })

  it('leaves the orb at rest in its own shape, with none of a jump’s light', () => {
    for (const s of [0, INTRO.aligned, INTRO.launch, INTRO_SECONDS]) {
      const { ahead, stretch, wake, burst, spark } = introAt(s)
      expect([ahead, stretch, wake, burst, spark]).toEqual([0, 1, 0, 0, 0])
    }
  })
})

describe('orb outro', () => {
  /** The run the orb brakes over: the launch's, backwards. */
  const RUN = (SPEED * RUN_SECONDS) / 2
  /** The camera as seen from the orb's own middle, which is `ahead` along -z in its frame. */
  const fromOrb = (m: ReturnType<typeof outroAt>) => m.camera.clone().add(v(0, 0, m.ahead))
  const steps = (from: number, to: number, step = 0.05) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)

  it('takes over from the flight without a jolt: the camera at the orb’s nose, both at SPEED', () => {
    const start = outroAt(0)
    expect(start.stage).toBe('arrive')
    // The orb has its whole braking run still to go, and the camera rides ahead of its far mouth,
    // on the bore's axis: where the launch left it.
    expect(start.ahead).toBeCloseTo(-RUN, 6)
    expect([fromOrb(start).x, fromOrb(start).y]).toEqual([0, 0])
    expect(fromOrb(start).z).toBeLessThan(-ORB.radius)
    expect(fromOrb(start).z).toBeCloseTo(introAt(INTRO_SECONDS).camera.z, 6)
    // Both move on along -z at SPEED; the camera has not yet turned from where the flight looked.
    const dt = 0.001
    const next = outroAt(dt)
    expect((next.ahead - start.ahead) / dt).toBeCloseTo(SPEED, -1)
    expect((start.camera.z - next.camera.z) / dt).toBeCloseTo(SPEED, -1)
    expect(Math.hypot(next.camera.x - start.camera.x, next.camera.y - start.camera.y) / dt).toBeLessThan(1)
    expect(start.turned).toBe(0)
    expect(start.fov).toBe(50)
    expect([start.lights, start.rings, start.power]).toEqual([1, 1, 0])
  })

  it('brakes the orb to rest as it launched, and keeps it there, whole, until the jump', () => {
    steps(0, RUN_SECONDS).slice(1).forEach((s) => expect(outroAt(s).ahead).toBeGreaterThan(outroAt(s - 0.05).ahead))
    for (const s of [RUN_SECONDS, OUTRO.facing, OUTRO.spool, OUTRO.jump]) expect(outroAt(s).ahead).toBeCloseTo(0, 9)
    for (const s of steps(0, OUTRO.jump)) {
      const moment = outroAt(s)
      expect(moment.ahead).toBeLessThanOrEqual(0)
      expect(moment.stretch).toBeLessThanOrEqual(1)
      expect([moment.wake, moment.burst, moment.spark]).toEqual([0, 0, 0])
      // It looks at the orb, wherever that is.
      expect(moment.look.distanceTo(v(0, 0, -moment.ahead))).toBeLessThan(1e-9)
    }
  })

  it('turns the camera to the orb while it peels off its nose, to the side away from the star', () => {
    expect(outroAt(OUTRO.facing / 2).turned).toBeCloseTo(0.5, 6)
    expect(outroAt(OUTRO.facing).turned).toBe(1)
    expect(outroAt(OUTRO.facing).stage).toBe('pan')
    steps(0, OUTRO.facing).slice(1).forEach((s) => expect(outroAt(s).turned).toBeGreaterThanOrEqual(outroAt(s - 0.05).turned))
    // Beside the bow: ahead of the orb's middle, off to -x, a little above.
    const peeled = fromOrb(outroAt(OUTRO.pan))
    expect(peeled.x).toBeLessThan(-ORB.radius)
    expect(peeled.z).toBeLessThan(-ORB.radius)
    expect(peeled.y).toBeGreaterThan(0)
  })

  it('pans across the bow and down the side the star lights, to rest behind the orb, clear of the hull', () => {
    const nose = fromOrb(outroAt(0)).length()
    let swept = 0
    let before = fromOrb(outroAt(OUTRO.peeled))
    for (const s of steps(0, OUTRO.jump)) {
      const at = fromOrb(outroAt(s))
      // Never nearer than at the nose, and never far.
      expect(at.length()).toBeGreaterThan(nose - 1e-6)
      expect(at.length()).toBeLessThan(ORB.radius * 4.5)
      // Once it is off the nose: always the same way round, seen from above (from -x to -z), but
      // for its tremble as power builds.
      if (s <= OUTRO.peeled) continue
      const turned = Math.atan2(before.x * at.z - before.z * at.x, before.x * at.x + before.z * at.z)
      expect(turned).toBeGreaterThanOrEqual(-0.002)
      swept += turned
      before = at
    }
    // More than half way round the orb.
    expect(swept).toBeGreaterThan(Math.PI)
    // The pan starts before the peel is over: the one move runs into the other.
    expect(OUTRO.pan).toBeLessThan(OUTRO.peeled)
    // Half way: on the star's side. At the end: behind the orb, still on that quarter, at rest.
    expect(fromOrb(outroAt((OUTRO.pan + OUTRO.behind) / 2)).x).toBeGreaterThan(ORB.radius * 2)
    const behind = fromOrb(outroAt(OUTRO.behind))
    expect(behind.z).toBeGreaterThan(ORB.radius * 2)
    expect(behind.x).toBeGreaterThan(0)
    expect(outroAt(OUTRO.behind - 0.01).camera.distanceTo(outroAt(OUTRO.behind).camera)).toBeLessThan(0.11)
    expect(OUTRO.behind).toBeLessThan(OUTRO.jump)
  })

  it('goes the other way round for a star on the other side', () => {
    for (const s of [0, 1.5, OUTRO.facing, 5, OUTRO.behind, OUTRO.jump + 0.3]) {
      const one = outroAt(s, 1)
      const other = outroAt(s, -1)
      expect(other.camera.x).toBeCloseTo(-one.camera.x, 9)
      expect([other.camera.y, other.camera.z]).toEqual([one.camera.y, one.camera.z])
      expect(other.look.equals(one.look)).toBe(true)
      expect([other.ahead, other.stretch, other.turned]).toEqual([one.ahead, one.stretch, one.turned])
    }
  })

  it('builds power, draws the orb in, and jumps it away along its bore, drawn out to nothing', () => {
    expect(outroAt(OUTRO.spool).power).toBe(0)
    expect(outroAt((OUTRO.spool + OUTRO.jump) / 2).power).toBeCloseTo(0.5, 6)
    expect(outroAt(OUTRO.jump).power).toBe(1)
    // Closing in on it as power builds.
    expect(outroAt(OUTRO.jump).fov).toBeLessThan(outroAt(OUTRO.spool).fov)
    // The crouch: drawn in a little along its bore, just before it goes.
    expect(outroAt(OUTRO.jump - 0.5).stretch).toBe(1)
    const crouch = outroAt(OUTRO.jump).stretch
    expect(crouch).toBeLessThan(1)
    expect(crouch).toBeGreaterThan(0.8)
    expect(outroAt(OUTRO.jump).stage).toBe('pan')

    // The jump: from that rest, faster all the time, and longer.
    const going = steps(OUTRO.jump, OUTRO.jump + LEAP.seconds, 0.02).map((s) => outroAt(s))
    expect(outroAt(OUTRO.jump + 0.01).stage).toBe('jump')
    going.slice(1).forEach((moment, i) => {
      expect(moment.ahead).toBeGreaterThan(going[i]!.ahead)
      expect(moment.stretch).toBeGreaterThan(going[i]!.stretch)
    })
    const strides = going.slice(1).map((moment, i) => moment.ahead - going[i]!.ahead)
    strides.slice(1).forEach((stride, i) => expect(stride).toBeGreaterThan(strides[i]!))
    // It starts gently enough to be seen going: still within its own length after three frames.
    expect(outroAt(OUTRO.jump + 0.05).ahead).toBeLessThan(ORB.radius)
    const gone = outroAt(OUTRO.jump + LEAP.seconds)
    expect(gone.ahead).toBeCloseTo(LEAP.reach, 6)
    expect(gone.stretch).toBeCloseTo(LEAP.stretch, 6)
    expect(outroAt(OUTRO_SECONDS).ahead).toBeLessThanOrEqual(LEAP.most)
  })

  it('leaves a wake that follows the orb, a burst where it left and a spark where it went, all out by the end', () => {
    const after = (tau: number) => outroAt(OUTRO.jump + tau)
    // The wake's tail stays where the orb was at first, then goes after it and catches it up.
    expect(after(LEAP.trail / 2).wake).toBe(0)
    expect(after(LEAP.trail / 2).ahead).toBeGreaterThan(0)
    for (const tau of steps(0, OUTRO_SECONDS - OUTRO.jump, 0.02)) expect(after(tau).wake).toBeLessThanOrEqual(after(tau).ahead)
    expect(after(LEAP.seconds).wake).toBeGreaterThan(0)
    expect(after(LEAP.seconds).wake).toBeLessThan(LEAP.reach)
    // The burst comes at once and is soon gone; the spark comes as the orb is lost to sight.
    expect(after(0.06).burst).toBeGreaterThan(0.95)
    expect(after(0.06).spark).toBe(0)
    expect(after(0.7).burst).toBe(0)
    expect(after(0.55).spark).toBeCloseTo(1, 6)
    const end = outroAt(OUTRO_SECONDS)
    expect(end.stage).toBe('jump')
    expect(end.wake).toBe(end.ahead)
    expect([end.burst, end.spark]).toEqual([0, 0])
  })

  it('stays put while the orb goes, shaken once, and looks a little way after it', () => {
    const rest = outroAt(OUTRO.jump).camera
    // The shake is small and soon over; the camera does not go with the orb.
    for (const tau of steps(0.01, 0.4, 0.03)) expect(outroAt(OUTRO.jump + tau).camera.distanceTo(rest)).toBeLessThan(1)
    expect(outroAt(OUTRO.jump + 0.1).camera.distanceTo(rest)).toBeGreaterThan(0.05)
    for (const tau of [0.5, 0.8, OUTRO_SECONDS - OUTRO.jump]) expect(outroAt(OUTRO.jump + tau).camera.distanceTo(rest)).toBeLessThan(0.11)
    // It looks down the bore's axis, the way the orb went: not at the orb, which is long gone.
    const end = outroAt(OUTRO_SECONDS)
    expect([end.look.x, end.look.y]).toEqual([0, 0])
    expect(end.look.z).toBeLessThan(-ORB.radius * 3)
    expect(end.look.z).toBeGreaterThan(-end.ahead / 10)
    expect(end.fov).toBeCloseTo(50, 6)
    expect(end.turned).toBe(1)
  })
})

describe('turn', () => {
  const x = v(1, 0, 0)
  const z = v(0, 0, 1)

  it('goes from one direction to another at an even rate', () => {
    expect(turn(x, z, 0).distanceTo(x)).toBeLessThan(1e-9)
    expect(turn(x, z, 1).distanceTo(z)).toBeLessThan(1e-9)
    const third = turn(x, z, 1 / 3)
    expect(third.length()).toBeCloseTo(1, 9)
    expect(third.angleTo(x)).toBeCloseTo(Math.PI / 6, 9)
    expect(third.angleTo(z)).toBeCloseTo(Math.PI / 3, 9)
    // In the plane of the two.
    expect(third.y).toBeCloseTo(0, 9)
  })

  it('stays where it is between two directions that are the same, and turns round the vertical for an about-turn', () => {
    expect(turn(x, x.clone(), 0.5).distanceTo(x)).toBeLessThan(1e-9)
    const half = turn(x, v(-1, 0, 0), 0.5)
    expect(half.length()).toBeCloseTo(1, 9)
    expect(half.y).toBeCloseTo(0, 9)
    expect(Math.abs(half.z)).toBeCloseTo(1, 9)
    expect(turn(x, v(-1, 0, 0), 1).distanceTo(v(-1, 0, 0))).toBeLessThan(1e-9)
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

  it('toggles the flyby, with the fade from black and nothing else over the view', () => {
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a')] }])
    act(() => render(<App />, root))
    expect(button().textContent).toContain('Flyby')
    expect(root.querySelector('#flyfade')).toBeNull()
    act(() => button().click())
    expect(flyby.value).toBe(true)
    expect(button().textContent).toContain('Stop flyby')
    act(() => {
      flybyStatus.value = { stage: 'approach', name: 'orca-rpi-extension', index: 0, total: 2 }
    })
    const fade = root.querySelector('#flyfade')
    expect(fade).not.toBeNull()
    // No HUD or cockpit: the view speaks for itself. The fade stays the same element through
    // every stage, so it plays once.
    for (const stage of ['aligned', 'launch', 'flying', 'arrive', 'pan', 'jump'] as const) {
      act(() => {
        flybyStatus.value = { stage, name: 'orca-rpi-extension', index: 0, total: 2 }
      })
      expect(root.querySelector('#flyfade')).toBe(fade)
      expect(root.querySelector('#flyhud, #cockpit')).toBeNull()
    }
    act(() => {
      flybyStatus.value = { stage: 'flying', name: 'zgw', index: 1, total: 2 }
    })
    act(() => button().click())
    expect(flyby.value).toBe(false)
  })

  it('is disabled without stars', () => {
    act(() => render(<App />, root))
    expect(button().disabled).toBe(true)
  })
})
