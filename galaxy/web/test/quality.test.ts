import { describe, expect, it } from 'vitest'
import { Mesh, Vector3 } from 'three'
import { atmosphereOf, lightInSurface } from '../src/scene/planet'
import { Quality, QUALITY_LEVELS } from '../src/scene/quality'

/** Feeds `seconds` of frames `dt` apart; answers how many times the level changed. */
function run(quality: Quality, dt: number, seconds: number): number {
  let changes = 0
  for (let t = 0; t < seconds; t += dt) if (quality.frame(dt)) changes++
  return changes
}

describe('Quality', () => {
  it('stays at the best level while frames keep up', () => {
    const quality = new Quality()
    expect(run(quality, 1 / 60, 30)).toBe(0)
    expect(quality.level).toBe(0)
  })

  it('steps down one level at a time while frames stay slow, then stops at the lowest', () => {
    const quality = new Quality()
    run(quality, 1 / 30, 4)
    expect(quality.level).toBe(1)
    run(quality, 1 / 30, 60)
    expect(quality.level).toBe(QUALITY_LEVELS.length - 1)
  })

  it('steps back up once frames have run fast for a while', () => {
    const quality = new Quality()
    run(quality, 1 / 30, 60)
    run(quality, 1 / 120, 11)
    expect(quality.level).toBe(QUALITY_LEVELS.length - 2)
  })

  it('ignores long gaps such as a hidden tab', () => {
    const quality = new Quality()
    expect(run(quality, 1, 30)).toBe(0)
    expect(quality.level).toBe(0)
  })

  it('lowers detail before the pixel ratio', () => {
    expect(QUALITY_LEVELS[1]!.maxPixelRatio).toBe(QUALITY_LEVELS[0]!.maxPixelRatio)
    expect(QUALITY_LEVELS[1]!.detail).toBeLessThan(QUALITY_LEVELS[0]!.detail)
  })
})

describe('atmosphereOf', () => {
  it('gives a rocky world with blue lowlands seas and a full blue sky', () => {
    const air = atmosphereOf('rock', [[20, 60, 110], [40, 110, 160], [60, 140, 80], [150, 130, 90]])
    expect(air.wet).toBe(true)
    expect(air.strength).toBe(1)
    expect(air.color.z).toBeGreaterThan(air.color.x)
  })

  it('gives a desert world thin dusty air and no seas', () => {
    const air = atmosphereOf('rock', [[60, 30, 20], [120, 60, 40], [190, 110, 70], [220, 170, 120]])
    expect(air.wet).toBe(false)
    expect(air.strength).toBeLessThan(1)
    expect(air.color.x).toBeGreaterThan(air.color.z)
  })

  it('never makes other kinds wet', () => {
    expect(atmosphereOf('ice', [[150, 170, 200], [210, 225, 240], [255, 255, 255], [120, 140, 180]]).wet).toBe(false)
  })
})

describe('lightInSurface', () => {
  it('turns the light with the spin, as body.vert turns the surface', () => {
    const body = new Mesh()
    body.scale.setScalar(3)
    const out = new Vector3()
    // Unspun: a light along +x stays along +x.
    lightInSurface(new Vector3(10, 0, 0), body, 0, out)
    expect(out.x).toBeCloseTo(1)
    // A quarter turn: x' = cos·x − sin·z = 0, z' = sin·x + cos·z = 1.
    lightInSurface(new Vector3(10, 0, 0), body, Math.PI / 2, out)
    expect(out.x).toBeCloseTo(0)
    expect(out.z).toBeCloseTo(1)
  })
})
