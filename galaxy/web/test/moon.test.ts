import { describe, expect, it } from 'vitest'
import { moonAt } from '../src/scene/planet'

describe('moonAt', () => {
  it('keeps the worker moon on a circle clear of the planet, on a tilted plane', () => {
    const radius = 3
    for (const t of [0, 0.1, 0.37, 1.2, 5]) {
      const p = moonAt(t, radius, 0.6)
      expect(p.length()).toBeCloseTo(radius * 1.9, 5)
    }
    // Tilted: it leaves the orbit plane (y = 0) of the planets.
    expect(Math.max(...[0.2, 0.4, 0.6, 0.8].map((t) => Math.abs(moonAt(t, radius, 0.6).y)))).toBeGreaterThan(1)
  })

  it('moves fast: well apart a tenth of a second later, back after one lap', () => {
    const a = moonAt(1, 3, 0.6)
    expect(a.distanceTo(moonAt(1.1, 3, 0.6))).toBeGreaterThan(2)
    expect(a.distanceTo(moonAt(1 + 1 / 0.85, 3, 0.6))).toBeLessThan(1e-6)
  })
})
