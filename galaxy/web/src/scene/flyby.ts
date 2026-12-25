// Flyby: glide round the orb ship, line up with its port, launch through it, then fly past every
// star in first person at one constant speed. At the last one the camera lets go of the orb, pans
// round it and watches it jump away.
//
// The intro (`introAt`) runs in the orb's own frame (orb.ts): the camera sweeps round the hull to
// the port and holds there while the rings come on, then runs down the bore and out the far side.
// The run accelerates evenly so the camera leaves the orb at exactly SPEED, and the flight goes on
// from there without a jolt.
//
// The flight is one elliptical orbit around all the stars, in the galaxy disc's own frame so it
// turns with the disc: no corners, only the gentle bends of an ellipse. The orb is placed so the
// launch leaves its bore straight along the orbit.
//
// The outro (`outroAt`) is in the orb's frame again, with the orb where it comes to rest: it
// brakes as it launched, the camera leaves its nose and pans round it, and it jumps. Pure maths
// over Vector3, so it is tested without WebGL.
import { CatmullRomCurve3, MathUtils, Vector3 } from 'three'

/** Flight speed in disc units per second, the same from launch to landing. */
export const SPEED = 130

/** How far outside the stars the orbit runs. */
export const PASS_SIDE = 95

/** The orb ship, in its own frame: a sphere round the origin with a bore through it along z, which
 *  widens in steps to a mouth at each end. The port is the mouth at +z; the launch runs down -z. */
export const ORB = { radius: 34, bore: 8, mouth: 20 } as const
/** Where the camera holds before the launch: on the bore's axis, looking into the port. */
export const HOLD = new Vector3(0, 0, 95)
/** How far past the orb's centre the camera is when the flight takes over. */
const EXIT = 60
/** The run from the hold to the flight: accelerating evenly from rest to SPEED. */
const RUN = HOLD.z + EXIT
export const RUN_SECONDS = (2 * RUN) / SPEED

/** The intro's beats, in seconds from take-off. */
export const INTRO = {
  /** The sweep round the orb ends at the hold. */
  aligned: 5.6,
  /** The port's rings come on over this span, the outermost first. */
  ringsOn: [2.2, 6.2] as const,
  /** Power builds from here, and the run starts at `launch`. */
  spool: 5.9,
  launch: 7,
} as const
export const INTRO_SECONDS = INTRO.launch + RUN_SECONDS

/** The sweep round the orb, in its frame. The orbit bends towards +x, so the stars it circles lie
 *  that way, and as a rule the galaxy's core, which lights the orb. The sweep starts off the other
 *  side, where nothing is in its way: on the orb's night side, with the core glowing behind it,
 *  and swings round to the hold. It stays well clear of the hull. */
const SWEEP = new CatmullRomCurve3(
  [
    new Vector3(-128, 36, 14),
    new Vector3(-118, 34, 62),
    new Vector3(-84, 26, 108),
    new Vector3(-40, 13, 118),
    new Vector3(-12, 4, 104),
    HOLD.clone(),
  ],
  false,
  'centripetal',
)

/** One moment of the orb on screen, in the frame the orb rests in: the intro and the outro are
 *  made of these. */
export type OrbMoment = {
  /** Camera and where it looks. */
  camera: Vector3
  look: Vector3
  /** 0..1: the hull's lights coming on; the port's rings coming on; power for a launch or a jump. */
  lights: number
  rings: number
  power: number
  /** Field of view. */
  fov: number
  /** The orb itself. `ahead`: how far along its heading (-z) it is from where it rests; negative
   *  while it is still on its way there. `stretch`: how far it is drawn out along its bore, 1
   *  being its own shape. */
  ahead: number
  stretch: number
  /** The light of a jump. The wake runs from `wake` (that far ahead) to the orb; `burst` (0..1)
   *  flashes where it left from, `spark` (0..1) where it went. */
  wake: number
  burst: number
  spark: number
}

/** The orb at rest in its own shape, as it is all through the intro. */
const AT_REST = { ahead: 0, stretch: 1, wake: 0, burst: 0, spark: 0 } as const

/** One moment of the intro. */
export type IntroMoment = OrbMoment & {
  stage: 'approach' | 'aligned' | 'launch'
  /** How far the camera has run from the hold. */
  run: number
}

const ramp = (s: number, from: number, to: number) => MathUtils.smootherstep(s, from, to)
/** The other way: 1 until `from`, down to 0 at `to`, and never a hair under it. */
const fall = (s: number, from: number, to: number) => Math.max(0, 1 - ramp(s, from, to))

/** The intro `s` seconds after take-off. */
export function introAt(s: number): IntroMoment {
  const lights = MathUtils.clamp(s / 2.4, 0, 1)
  const rings = MathUtils.clamp((s - INTRO.ringsOn[0]) / (INTRO.ringsOn[1] - INTRO.ringsOn[0]), 0, 1)
  const tau = Math.max(0, s - INTRO.launch)
  const accel = SPEED / RUN_SECONDS
  const run = Math.min(RUN, 0.5 * accel * tau * tau)
  const power = s < INTRO.spool ? 0 : s < INTRO.launch ? 0.5 * ramp(s, INTRO.spool, INTRO.launch) : 0.5 + 0.5 * ramp(tau, 0, 0.6)
  const ahead = (from: Vector3) => new Vector3(from.x, from.y, from.z - 200)
  if (s < INTRO.aligned) {
    // Slow off the mark, so the picture fades in on the opening view, and slowing to a stop at
    // the hold. Looking at the orb: on the axis that is straight down the bore.
    const camera = SWEEP.getPointAt(ramp(s, 0, INTRO.aligned))
    return { ...AT_REST, stage: 'approach', camera, look: new Vector3(), lights, rings, power, run, fov: 50 }
  }
  if (s < INTRO.launch) {
    // Holding: one slow rise and fall, back at rest for the launch.
    const breath = Math.sin((Math.PI * (s - INTRO.aligned)) / (INTRO.launch - INTRO.aligned)) * 0.12
    const camera = HOLD.clone().add(new Vector3(0, breath, 0))
    return { ...AT_REST, stage: 'aligned', camera, look: ahead(camera), lights, rings, power, run, fov: 50 }
  }
  // The launch: down the bore, a little shake that settles as speed builds.
  const shake = 0.08 * power * Math.max(0, 1 - tau / RUN_SECONDS)
  const camera = HOLD.clone().add(new Vector3(Math.sin(s * 53) * shake, Math.sin(s * 41) * shake, -run))
  const fov = 50 + 12 * ramp(tau, 0, RUN_SECONDS)
  return { ...AT_REST, stage: 'launch', camera, look: ahead(camera), lights, rings, power, run, fov }
}

/** The outro's beats, in seconds from the end of the flight. */
export const OUTRO = {
  /** By here the camera has turned from where the flight left it looking to the orb. */
  facing: 2.4,
  /** The camera is off the orb's nose and beside its bow by `peeled`; the pan round the orb
   *  starts at `pan`, before that, so the one move runs into the other. */
  peeled: 2.8,
  pan: 2,
  /** Power builds from here. */
  spool: 6.4,
  /** The pan ends here, behind the orb. */
  behind: 8.4,
  /** The orb jumps. */
  jump: 8.8,
} as const
/** How long the view stays on the orb's going: until the last of its light is out. */
const AFTER_JUMP = 1.1
export const OUTRO_SECONDS = OUTRO.jump + AFTER_JUMP

/** The jump. From rest the orb is `reach` away after `seconds`, faster all the time, and drawn
 *  out `stretch` times along its bore by then, which is where it is last seen. Its wake's tail
 *  follows `trail` seconds behind it. Nothing goes past `most`: the far end of what the camera
 *  sees. */
export const LEAP = { seconds: 0.5, reach: 5200, stretch: 36, trail: 0.22, most: 9000 } as const
/** Just before it jumps the orb draws in along its bore to this, like a spring. */
const CROUCH = 0.9
/** After the jump the camera looks this far down the way the orb went. */
const FOLLOW = 240

export const leapAt = (tau: number) => (tau <= 0 ? 0 : Math.min(LEAP.most, LEAP.reach * (tau / LEAP.seconds) ** 3))

/** The camera's way round the orb, as seen from the orb's middle, in two moves. Clear of the hull
 *  all the way.
 *
 *  It peels off the orb's nose, where it rode through the flight, to beside the bow on the side
 *  away from the last star: the orb slides into the picture next to the star. Then it pans:
 *  across the bow, down the side the star lights, and round to behind that quarter, from where
 *  the jump runs away into the picture. Drawn here for a star off to +x, the side the orbit bends
 *  to, where the stars it circles are as a rule; `outroAt` mirrors it for a star on the other. */
const PEELED = new Vector3(-50, 12, -100)
const PEEL = new CatmullRomCurve3([new Vector3(0, 0, -EXIT), new Vector3(-24, 6, -84), PEELED.clone()], false, 'centripetal')
const PAN = new CatmullRomCurve3(
  [
    PEELED.clone(),
    new Vector3(5, 16, -124),
    new Vector3(62, 19, -110),
    new Vector3(108, 21, -66),
    new Vector3(127, 22, -5),
    new Vector3(114, 23, 55),
    new Vector3(76, 23, 100),
    new Vector3(34, 22, 121),
  ],
  false,
  'centripetal',
)

/** 0..1 over 0..1 at one steady pace, but from rest and back to rest: it picks the pace up over
 *  the first `ease` of the way and loses it over the last. */
function glide(x: number, ease: number): number {
  const c = MathUtils.clamp(x, 0, 1)
  // The way covered while picking up the pace: smoothstep's integral.
  const picked = (r: number) => ease * (r ** 3 - r ** 4 / 2)
  const whole = 1 - ease
  if (c < ease) return picked(c / ease) / whole
  if (c > 1 - ease) return 1 - picked((1 - c) / ease) / whole
  return (ease / 2 + c - ease) / whole
}

/** One moment of the outro. */
export type OutroMoment = OrbMoment & {
  stage: 'arrive' | 'pan' | 'jump'
  /** 0..1: how far the camera has turned from where the flight left it looking to `look`. */
  turned: number
}

/** The outro `s` seconds after the flight ended. The frame is the orb's, where it comes to rest.
 *  `side`: which side of the orb the last star is on, 1 for +x and -1 for -x. */
export function outroAt(s: number, side: 1 | -1 = 1): OutroMoment {
  // The orb brakes as it launched: evenly, over the same run, so it starts at exactly SPEED.
  const left = Math.max(0, RUN_SECONDS - s)
  const toGo = 0.5 * (SPEED / RUN_SECONDS) * left * left
  const tau = s - OUTRO.jump
  const jumped = tau > 0
  const power = ramp(s, OUTRO.spool, OUTRO.jump)
  const ahead = jumped ? leapAt(tau) : 0 - toGo
  // Drawn in a little just before the jump, then out until there is nothing left to see.
  const stretch = jumped
    ? MathUtils.lerp(CROUCH, LEAP.stretch, ramp(tau, 0, LEAP.seconds))
    : MathUtils.lerp(1, CROUCH, ramp(s, OUTRO.jump - 0.4, OUTRO.jump))
  // The camera goes with the orb until it has stopped, and stays where it is when the orb jumps.
  // The pan starts while the peel is still slowing down, so the camera never quite stands still.
  const camera = PEEL.getPointAt(glide(s / OUTRO.peeled, 0.5))
    .add(PAN.getPointAt(glide((s - OUTRO.pan) / (OUTRO.behind - OUTRO.pan), 0.25)))
    .sub(PEELED)
  camera.z += toGo
  // It trembles as power builds, and shakes as the orb goes.
  const shake = jumped ? 0.6 * Math.max(0, 1 - tau / 0.45) ** 2 : 0.05 * power
  camera.x += Math.sin(s * 61) * shake
  camera.y += Math.sin(s * 47) * shake
  camera.x *= side
  // At the orb; then a little way after it.
  const look = new Vector3(0, 0, jumped ? -FOLLOW * ramp(tau, 0, 0.9) : toGo)
  return {
    stage: s < OUTRO.facing ? 'arrive' : jumped ? 'jump' : 'pan',
    camera,
    look,
    turned: ramp(s, 0, OUTRO.facing),
    lights: 1,
    rings: 1,
    power,
    // Closing in a little as power builds, and letting go again once the orb is away.
    fov: 50 - 2.5 * power * fall(tau, 0, 0.6),
    ahead,
    stretch,
    wake: jumped ? leapAt(tau - LEAP.trail) : 0,
    burst: jumped ? MathUtils.smoothstep(tau, 0, 0.06) * fall(tau, 0.06, 0.65) : 0,
    spark: jumped ? MathUtils.smoothstep(tau, 0.4, 0.55) * fall(tau, 0.55, AFTER_JUMP) : 0,
  }
}

/** The direction `k` of the way round from `from` to `to` (both unit vectors): a turn at an even
 *  rate, where a line between two points looked at would swing as the camera moves past them. */
export function turn(from: Vector3, to: Vector3, k: number): Vector3 {
  const angle = from.angleTo(to)
  const axis = new Vector3().crossVectors(from, to)
  // Facing the same way, or straight back: for an about-turn any axis serves, so round the vertical.
  if (axis.lengthSq() < 1e-12) axis.set(0, 1, 0)
  return from.clone().applyAxisAngle(axis.normalize(), angle * k)
}

export type FlybyRoute = {
  curve: CatmullRomCurve3
  /** Seconds the flight takes at SPEED. */
  duration: number
  /** Per star, in visiting order: where along the route (0..1, by distance) it is passed. */
  passes: number[]
  /** The visiting order: indices into the stars given. */
  order: number[]
  /** Where the orbit starts, and the direction it starts in (unit, in the disc plane). */
  start: Vector3
  heading: Vector3
  /** Where it ends, beside the last star, and the direction it ends in. */
  end: Vector3
  arrival: Vector3
}

/** The orbit's height above the disc, clear of the suns and their planets. */
export const ORBIT_HEIGHT = 40
/** The smallest semi-axis, and the narrowest the ellipse may be (minor / major): together they
 *  keep the tightest bend gentle. */
export const MIN_SEMI_AXIS = 180
export const MIN_ASPECT = 0.5

/** One elliptical orbit around all the stars (in the disc's frame); null without stars.
 *
 *  The ellipse is fitted to the stars: centred on their middle, its major axis along their
 *  spread, its size from how far they reach, plus PASS_SIDE so it passes outside them. The flight
 *  starts in the middle of the widest gap between stars and runs once round, so every star is
 *  passed in one sweep, and ends beside the last. An ellipse has no corners: the tightest bend is
 *  where it is narrowest, which MIN_SEMI_AXIS and MIN_ASPECT keep wide. */
export function ellipseRoute(stars: Vector3[]): FlybyRoute | null {
  const n = stars.length
  if (!n) return null
  const cx = stars.reduce((sum, p) => sum + p.x, 0) / n
  const cz = stars.reduce((sum, p) => sum + p.z, 0) / n
  let sxx = 0
  let szz = 0
  let sxz = 0
  for (const p of stars) {
    sxx += (p.x - cx) ** 2 / n
    szz += (p.z - cz) ** 2 / n
    sxz += ((p.x - cx) * (p.z - cz)) / n
  }
  // The principal axes of the stars' spread.
  const angle = 0.5 * Math.atan2(2 * sxz, sxx - szz)
  const e1 = { x: Math.cos(angle), z: Math.sin(angle) }
  const e2 = { x: -Math.sin(angle), z: Math.cos(angle) }
  const along = (p: Vector3, e: { x: number; z: number }) => (p.x - cx) * e.x + (p.z - cz) * e.z
  const var1 = stars.reduce((sum, p) => sum + along(p, e1) ** 2, 0) / n
  const var2 = stars.reduce((sum, p) => sum + along(p, e2) ** 2, 0) / n
  // Points spread round an ellipse have a variance of half its semi-axis squared.
  const a = Math.max(MIN_SEMI_AXIS, Math.sqrt(2 * var1) + PASS_SIDE)
  const b = Math.max(MIN_SEMI_AXIS, a * MIN_ASPECT, Math.sqrt(2 * var2) + PASS_SIDE)
  const at = (phi: number) =>
    new Vector3(
      cx + e1.x * a * Math.cos(phi) + e2.x * b * Math.sin(phi),
      ORBIT_HEIGHT,
      cz + e1.z * a * Math.cos(phi) + e2.z * b * Math.sin(phi),
    )

  // Each star's angle on the ellipse, then the widest gap between neighbours: start in its middle.
  const TAU = Math.PI * 2
  const theta = stars.map((p) => {
    const t = Math.atan2(along(p, e2) / b, along(p, e1) / a)
    return t < 0 ? t + TAU : t
  })
  const sorted = theta.map((t, i) => ({ t, i })).sort((x, y) => x.t - y.t)
  let gapAfter = sorted.length - 1
  let gap = sorted[0]!.t + TAU - sorted[sorted.length - 1]!.t
  for (let k = 0; k < sorted.length - 1; k++) {
    const g = sorted[k + 1]!.t - sorted[k]!.t
    if (g > gap) {
      gap = g
      gapAfter = k
    }
  }
  const phi0 = sorted[gapAfter]!.t + gap / 2
  // Visiting order: the stars after the gap, round to the one before it.
  const visits = sorted.map((_, k) => sorted[(gapAfter + 1 + k) % sorted.length]!)
  const unwrap = (t: number) => (t < phi0 ? t + TAU : t)
  const phiEnd = unwrap(visits[visits.length - 1]!.t)

  // Sampled densely; the curve through the samples gives distance along it for a constant speed.
  const samples = Math.max(64, Math.ceil(((phiEnd - phi0) / TAU) * 360))
  const points = Array.from({ length: samples + 1 }, (_, k) => at(phi0 + ((phiEnd - phi0) * k) / samples))
  const curve = new CatmullRomCurve3(points, false, 'centripetal')
  const lengths = curve.getLengths(samples)
  const length = lengths[samples]!
  const passes = visits.map(({ t }) => Math.min(1, lengths[Math.round(((unwrap(t) - phi0) / (phiEnd - phi0)) * samples)]! / length))
  /** The way the orbit runs at `phi`. */
  const headingAt = (phi: number) =>
    new Vector3(-e1.x * a * Math.sin(phi) + e2.x * b * Math.cos(phi), 0, -e1.z * a * Math.sin(phi) + e2.z * b * Math.cos(phi)).normalize()
  return {
    curve,
    duration: length / SPEED,
    passes,
    order: visits.map((v) => v.i),
    start: at(phi0),
    heading: headingAt(phi0),
    end: at(phiEnd),
    arrival: headingAt(phiEnd),
  }
}

/** How far along the route (0..1, by distance) the flight is after `seconds`: one constant speed. */
export function flightProgress(seconds: number, duration: number): number {
  return duration > 0 ? MathUtils.clamp(seconds / duration, 0, 1) : 1
}

/** How long the star labels take to come back once the flight is out of the orb, and to go again
 *  before the outro. */
export const LABELS_SECONDS = 1.2

/** How much the star labels show `flown` seconds into a flight of `duration`, 0..1. Never over
 *  the orb: they fade in once the flight is out of it, and out again before the outro brings it
 *  back. */
export function starLabels(flown: number, duration: number): number {
  return MathUtils.clamp(Math.min(flown, duration - flown) / LABELS_SECONDS, 0, 1)
}

/** The star being flown to: the first not yet passed; the last one once all are. */
export function currentStar(progress: number, passes: number[]): number {
  const next = passes.findIndex((u) => u > progress + 1e-6)
  return next < 0 ? passes.length - 1 : next
}
