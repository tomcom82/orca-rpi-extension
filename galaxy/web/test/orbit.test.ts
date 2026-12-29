import { describe, expect, it } from 'vitest'
import { hashString } from '../src/palette'
import { keplerAt, ORBITS, ringOrbits, ringRadiusAt } from '../src/scene/orbit'

const seeds = Array.from({ length: 200 }, (_, i) => hashString(`project-${i}`))

describe('age-ring orbits', () => {
  it('are ellipses, the same for the same seed, different between systems', () => {
    const rings = ringOrbits(seeds[0]!)
    expect(ringOrbits(seeds[0]!)).toEqual(rings)
    rings.forEach((ring, i) => {
      expect(ring.a).toBe(ORBITS[i])
      expect(ring.e).toBeGreaterThan(0.05)
      expect(ring.e).toBeLessThan(0.2)
    })
    expect(new Set(seeds.map((s) => ringOrbits(s)[0]!.periapsis.toFixed(3))).size).toBeGreaterThan(50)
  })

  it('nest without crossing, in every direction, for every system', () => {
    for (const seed of seeds) {
      const rings = ringOrbits(seed)
      for (let k = 0; k < 360; k++) {
        const a = (k / 360) * Math.PI * 2
        for (let i = 1; i < rings.length; i++) {
          expect(ringRadiusAt(rings[i]!, a) - ringRadiusAt(rings[i - 1]!, a)).toBeGreaterThan(8)
        }
      }
    }
  })

  it('keeps a planet on its ring, fast near the sun and slow far out', () => {
    const ring = ringOrbits(seeds[3]!)[1]!
    for (const m of [0, 0.4, 1.3, 2.9, 4.4, 6]) {
      const { angle, radius } = keplerAt(ring, m)
      expect(radius).toBeCloseTo(ringRadiusAt(ring, angle), 6)
    }
    // Periapsis at mean anomaly 0, apoapsis at pi.
    expect(keplerAt(ring, 0).radius).toBeCloseTo(ring.a * (1 - ring.e), 6)
    expect(keplerAt(ring, Math.PI).radius).toBeCloseTo(ring.a * (1 + ring.e), 6)
    const sweep = (m: number) => {
      const d = keplerAt(ring, m + 0.01).angle - keplerAt(ring, m).angle
      return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)))
    }
    expect(sweep(0)).toBeGreaterThan(sweep(Math.PI) * 1.4)
  })

  it('goes round slower further out, by Kepler\'s third law', () => {
    const [inner, middle, outer] = ringOrbits(seeds[0]!)
    expect(middle!.motion / inner!.motion).toBeCloseTo((30 / 47) ** 1.5, 6)
    expect(outer!.motion).toBeLessThan(middle!.motion)
  })
})
