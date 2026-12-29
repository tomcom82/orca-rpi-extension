// The age rings as Kepler orbits: each ring is an ellipse with the sun in one focus, and a planet
// on it keeps to that ellipse, quick past the sun (periapsis) and slow far out (apoapsis), as
// Kepler's second law has it. Inner rings go round faster, by his third law.

/** Semi-major axis per age ring: this week, last week, older. */
export const ORBITS = [30, 47, 64] as const

/** Eccentricity per ring before each system's own jitter, and how much that jitter may add. */
const ECCENTRICITY = [0.09, 0.12, 0.14] as const
const ECCENTRICITY_JITTER = 0.035
/** How far a ring's long axis may turn away from the system's own, either way (radians). */
const TWIST = 0.3
/** Mean motion of the innermost ring (radians per second); the rest follow Kepler's third law. */
const INNER_MOTION = 0.18

/** One ring's ellipse in the system's xz plane. The sun sits in the focus at the origin. */
export interface RingOrbit {
  /** Semi-major axis. */
  a: number
  /** Eccentricity, 0 a circle. */
  e: number
  /** The direction of periapsis, the near point to the sun (radians in the xz plane). */
  periapsis: number
  /** Mean motion: radians of mean anomaly per second. */
  motion: number
}

/** The three rings of the system with this seed: the same name gives the same ellipses. The long
 *  axes stay close to one shared direction, so the rings nest and never cross. */
export function ringOrbits(seed: number): RingOrbit[] {
  const base = ((seed >>> 7) % 360) * (Math.PI / 180)
  return ORBITS.map((a, i) => {
    const jitter = ((seed >>> (11 + i * 4)) % 16) / 15
    const twist = (((seed >>> (23 + i * 3)) % 8) / 7 - 0.5) * 2 * TWIST
    return {
      a,
      e: ECCENTRICITY[i]! + jitter * ECCENTRICITY_JITTER,
      periapsis: base + twist,
      motion: INNER_MOTION * (ORBITS[0] / a) ** 1.5,
    }
  })
}

/** The ring's distance from the sun in direction `angle` (radians in the xz plane). */
export function ringRadiusAt(orbit: RingOrbit, angle: number): number {
  return (orbit.a * (1 - orbit.e * orbit.e)) / (1 + orbit.e * Math.cos(angle - orbit.periapsis))
}

/** Where a body is on the ring at mean anomaly `mean`: its direction from the sun and distance. */
export function keplerAt(orbit: RingOrbit, mean: number): { angle: number; radius: number } {
  const { a, e } = orbit
  // Kepler's equation, M = E - e sin E, by Newton's method; a few steps suffice for small e.
  let E = mean
  for (let i = 0; i < 5; i++) E -= (E - e * Math.sin(E) - mean) / (1 - e * Math.cos(E))
  const x = a * (Math.cos(E) - e)
  const z = a * Math.sqrt(1 - e * e) * Math.sin(E)
  return { angle: orbit.periapsis + Math.atan2(z, x), radius: a * (1 - e * Math.cos(E)) }
}
