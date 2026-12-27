import { describe, expect, it } from 'vitest'
import { FrameCounter } from '../src/scene/frameCounter'

/** Feeds `seconds` of frames `dt` apart; answers the readings the counter gave. */
function run(counter: FrameCounter, dt: number, seconds: number): number[] {
  const readings: number[] = []
  for (let t = 0; t < seconds; t += dt) {
    const rate = counter.frame(dt)
    if (rate !== null) readings.push(rate)
  }
  return readings
}

describe('FrameCounter', () => {
  it('reads the rate after half a second, then stays quiet while it holds', () => {
    expect(run(new FrameCounter(), 1 / 60, 1)).toEqual([60])
  })

  it('reads again when the rate changes', () => {
    const counter = new FrameCounter()
    expect(run(counter, 1 / 60, 1)).toEqual([60])
    // The window that spans the switch may give a blend (58) first; the readings end on 30.
    expect(run(counter, 1 / 30, 1).at(-1)).toBe(30)
  })

  it('reads nothing before half a second has passed', () => {
    expect(run(new FrameCounter(), 1 / 60, 0.45)).toEqual([])
  })

  it('ignores long gaps such as a hidden tab', () => {
    const counter = new FrameCounter()
    // Short stretches of smooth frames, each followed by a tab switch: no dip, only the one reading.
    const readings = run(counter, 1 / 60, 0.3)
    for (let i = 0; i < 5; i++) {
      if (counter.frame(1) !== null) readings.push(-1)
      readings.push(...run(counter, 1 / 60, 0.3))
    }
    expect(readings).toEqual([60])
  })

  it('ignores gaps of zero or less', () => {
    const counter = new FrameCounter()
    for (let i = 0; i < 100; i++) {
      expect(counter.frame(0)).toBeNull()
      expect(counter.frame(-1 / 60)).toBeNull()
    }
    expect(run(counter, 1 / 60, 1)).toEqual([60])
  })
})
