// Keeps the galaxy smooth on weaker machines. It watches the time between frames and, when frames
// keep running slow, steps the picture down: first fewer noise octaves up close, then a lower
// pixel ratio. When frames have long run fast again it steps back up one level at a time.

export type QualityLevel = {
  /** Highest device pixel ratio to render at. */
  maxPixelRatio: number
  /** 0..1: extra surface detail up close (uDetail). */
  detail: number
}

/** Best first. */
export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { maxPixelRatio: 2, detail: 1 },
  { maxPixelRatio: 2, detail: 0.34 },
  { maxPixelRatio: 1.5, detail: 0 },
  { maxPixelRatio: 1, detail: 0 },
]

/** Slower than this (about 45 fps), sustained, steps down. */
const SLOW = 1 / 45
/** Faster than this (about 57 fps), sustained, may step up. */
const FAST = 1 / 57
/** How long frames must stay slow before stepping down, and fast before stepping up (seconds). */
const DOWN_AFTER = 2
const UP_AFTER = 8
/** How quickly the average follows new frames (share per frame). */
const SMOOTHING = 0.05

export class Quality {
  level = 0
  private average = 1 / 60
  private slowFor = 0
  private fastFor = 0
  /** Since the last change: waits before judging the new level. */
  private settling = 1

  get current(): QualityLevel {
    return QUALITY_LEVELS[this.level]!
  }

  /** Feeds one frame's `dt` (seconds); answers whether the level changed. Gaps longer than a
   *  quarter second (a hidden tab, a breakpoint) say nothing about the GPU and are skipped. */
  frame(dt: number): boolean {
    if (dt <= 0 || dt > 0.25) return false
    if (this.settling > 0) {
      this.settling -= dt
      return false
    }
    this.average += (dt - this.average) * SMOOTHING
    this.slowFor = this.average > SLOW ? this.slowFor + dt : 0
    this.fastFor = this.average < FAST ? this.fastFor + dt : 0
    if (this.slowFor >= DOWN_AFTER && this.level < QUALITY_LEVELS.length - 1) return this.change(this.level + 1)
    if (this.fastFor >= UP_AFTER && this.level > 0) return this.change(this.level - 1)
    return false
  }

  private change(level: number): boolean {
    this.level = level
    this.slowFor = this.fastFor = 0
    this.average = 1 / 60
    this.settling = 1
    return true
  }
}
