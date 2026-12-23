import { describe, expect, it } from 'vitest'
import { formedAt } from '../src/scene/uniforms'

describe('formedAt', () => {
  it('forms the middle before the edge, and everything by the end', () => {
    expect(formedAt(0, 0)).toBe(0)
    expect(formedAt(0.3, 50)).toBeGreaterThan(formedAt(0.3, 500))
    expect(formedAt(0.3, 600)).toBe(0)
    for (const r of [0, 200, 700, 1200]) expect(formedAt(1, r)).toBeCloseTo(1)
  })

  it('never goes back while forming', () => {
    let last = 0
    for (let form = 0; form <= 1; form += 0.01) {
      const now = formedAt(form, 350)
      expect(now).toBeGreaterThanOrEqual(last)
      last = now
    }
  })
})
