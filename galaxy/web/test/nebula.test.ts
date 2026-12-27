import { describe, expect, it } from 'vitest'
import { NEBULA_TEXTURE_SIZE, nebulaTexels, periodicNoise } from '../src/scene/nebula'

describe('periodicNoise', () => {
  it('repeats after its period in both directions', () => {
    for (const [x, y] of [[0.3, 0.7], [1.9, 2.2], [3.5, 0.1]] as const) {
      const n = periodicNoise(x, y, 4, 7)
      expect(periodicNoise(x + 4, y, 4, 7)).toBeCloseTo(n, 9)
      expect(periodicNoise(x, y + 4, 4, 7)).toBeCloseTo(n, 9)
    }
  })
})

describe('nebulaTexels', () => {
  const size = NEBULA_TEXTURE_SIZE
  const started = performance.now()
  const data = nebulaTexels()
  const ms = performance.now() - started
  const at = (i: number, j: number, c: number) => data[(j * size + i) * 4 + c]!

  it('is quick enough to make on page load', () => {
    expect(ms).toBeLessThan(250)
  })

  it('tiles without a seam: the last column runs on into the first as neighbours do', () => {
    for (const c of [0, 1, 2]) {
      let seam = 0, inside = 0
      for (let j = 0; j < size; j++) {
        seam += Math.abs(at(size - 1, j, c) - at(0, j, c))
        inside += Math.abs(at(size / 2, j, c) - at(size / 2 + 1, j, c))
        seam += Math.abs(at(j, size - 1, c) - at(j, 0, c))
        inside += Math.abs(at(j, size / 2, c) - at(j, size / 2 + 1, c))
      }
      expect(seam).toBeLessThan(inside * 2.5)
    }
  })

  it('uses most of the range in every channel, so the shapes have contrast', () => {
    for (const c of [0, 1, 2]) {
      let lo = 255, hi = 0
      for (let k = c; k < data.length; k += 4) {
        lo = Math.min(lo, data[k]!)
        hi = Math.max(hi, data[k]!)
      }
      expect(hi - lo).toBeGreaterThan(150)
    }
  })
})
