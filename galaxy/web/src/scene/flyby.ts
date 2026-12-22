// Flyby: board a shuttle in a carrier's hangar, launch out of the bay, then fly past every star in
// first person at one constant speed, ending at the last one.
//
// The intro (`introAt`) runs in the carrier's own frame (carrier.ts): walk up to the shuttle, take
// the seat while the bay doors open, count down, launch. The run accelerates evenly so the shuttle
// leaves the bay at exactly SPEED, and the flight goes on from there without a jolt.
//
// The flight is one elliptical orbit around all the stars, in the galaxy disc's own frame so it
// turns with the disc: no corners, only the gentle bends of an ellipse. The carrier is placed so
// the launch leaves its bay straight along the orbit. Pure maths over Vector3, so it is tested
// without WebGL.
import { CatmullRomCurve3, MathUtils, Vector3 } from 'three'

/** Flight speed in disc units per second, the same from launch to landing. */
export const SPEED = 130

/** How far outside the stars the orbit runs. */
export const PASS_SIDE = 95

/** The carrier's hangar bay, in its own frame: the doors at z = 0, the back wall at z = length. */
export const BAY = { width: 44, height: 18, length: 130, doorWidth: 28, doorHeight: 14, shuttleZ: 72 } as const
/** Where the camera rides, in the bay's frame: just in front of the shuttle's nose, at cockpit
 *  height, so the shuttle itself is never in view. */
export const SEAT = new Vector3(0, 4.5, BAY.shuttleZ - 2)
/** How far past the doors the shuttle is when the flight takes over. */
const EXIT = 40
/** The run from the seat to the flight: accelerating evenly from rest to SPEED. */
const RUN = SEAT.z + EXIT
export const RUN_SECONDS = (2 * RUN) / SPEED

/** The intro's beats, in seconds from take-off. */
export const INTRO = {
  /** The walk up to the shuttle ends in the seat. */
  seated: 4.2,
  /** The bay doors slide open over this span. */
  doorsOpen: [2.8, 5.4] as const,
  /** Engines spool up from here, and the run starts at `launch`. */
  spool: 6.2,
  launch: 7.2,
} as const
export const INTRO_SECONDS = INTRO.launch + RUN_SECONDS

/** The walk from the back of the bay to the seat, in the bay's frame: up the right-hand side,
 *  clear of the orbiter's wing, round its nose, and into place in front of it. */
const WALK = new CatmullRomCurve3(
  [new Vector3(12, 3.2, 124), new Vector3(12.5, 3.6, 100), new Vector3(11, 4.2, 80), new Vector3(6, 4.5, 69.5), SEAT.clone()],
  false,
  'centripetal',
)

/** One moment of the intro. */
export type IntroMoment = {
  stage: 'boarding' | 'seated' | 'launch'
  /** Camera and where it looks, in the bay's frame. */
  camera: Vector3
  look: Vector3
  /** 0..1: lamps switching on down the bay; doors open; engine power. */
  lamps: number
  doors: number
  engines: number
  /** How far the shuttle has run towards the doors. */
  run: number
  /** Seconds to launch while seated, as the HUD counts them; null otherwise. */
  countdown: number | null
  /** Field of view: it widens as the shuttle accelerates. */
  fov: number
}

const ramp = (s: number, from: number, to: number) => MathUtils.smootherstep(s, from, to)

/** The intro `s` seconds after take-off. */
export function introAt(s: number): IntroMoment {
  const lamps = MathUtils.clamp(s / 2.2, 0, 1)
  const doors = ramp(s, INTRO.doorsOpen[0], INTRO.doorsOpen[1])
  const tau = Math.max(0, s - INTRO.launch)
  const accel = SPEED / RUN_SECONDS
  const run = Math.min(RUN, 0.5 * accel * tau * tau)
  const engines = s < INTRO.spool ? 0 : s < INTRO.launch ? 0.5 * ramp(s, INTRO.spool, INTRO.launch) : 0.5 + 0.5 * ramp(tau, 0, 0.6)
  const ahead = (from: Vector3) => new Vector3(from.x, from.y, from.z - 200)
  if (s < INTRO.seated) {
    const camera = WALK.getPointAt(ramp(s, 0, INTRO.seated))
    // Looking at the shuttle while walking up, then out through the doors once in place.
    const look = new Vector3(0, 3.5, SEAT.z + 12).lerp(ahead(SEAT), ramp(s, INTRO.seated - 1.6, INTRO.seated))
    return { stage: 'boarding', camera, look, lamps, doors, engines, run, countdown: null, fov: 50 }
  }
  if (s < INTRO.launch) {
    const camera = SEAT.clone().add(new Vector3(0, Math.sin(s * 2) * 0.03, 0))
    return { stage: 'seated', camera, look: ahead(camera), lamps, doors, engines, run, countdown: Math.ceil(INTRO.launch - s), fov: 50 }
  }
  // The launch: down the bay, a little shake that settles as speed builds.
  const shake = 0.08 * engines * Math.max(0, 1 - tau / RUN_SECONDS)
  const camera = SEAT.clone().add(new Vector3(Math.sin(s * 53) * shake, Math.sin(s * 41) * shake, -run))
  const fov = 50 + 12 * ramp(tau, 0, RUN_SECONDS)
  return { stage: 'launch', camera, look: ahead(camera), lamps, doors, engines, run, countdown: null, fov }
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
  const heading = new Vector3(
    -e1.x * a * Math.sin(phi0) + e2.x * b * Math.cos(phi0),
    0,
    -e1.z * a * Math.sin(phi0) + e2.z * b * Math.cos(phi0),
  ).normalize()
  return { curve, duration: length / SPEED, passes, order: visits.map((v) => v.i), start: at(phi0), heading }
}

/** How far along the route (0..1, by distance) the flight is after `seconds`: one constant speed. */
export function flightProgress(seconds: number, duration: number): number {
  return duration > 0 ? MathUtils.clamp(seconds / duration, 0, 1) : 1
}

/** The star being flown to: the first not yet passed; the last one once all are. */
export function currentStar(progress: number, passes: number[]): number {
  const next = passes.findIndex((u) => u > progress + 1e-6)
  return next < 0 ? passes.length - 1 : next
}
