// Counts frames for the F key's fps readout: one rounded rate per half second, only when it changed.
// Unlike Quality's smoothed average it shows the true rate, slow frames included.

/** Seconds per reading. */
const WINDOW = 0.5
/** A longer gap is a hidden tab or a breakpoint, not a slow frame. */
const MAX_GAP = 0.25

export class FrameCounter {
  private frames = 0
  private elapsed = 0
  private shown: number | null = null

  /** Feeds one frame's raw gap (seconds); answers a new rounded rate, or null when there is none. */
  frame(gap: number): number | null {
    if (gap <= 0 || gap > MAX_GAP) return null
    this.frames++
    this.elapsed += gap
    if (this.elapsed < WINDOW) return null
    const rate = Math.round(this.frames / this.elapsed)
    this.frames = this.elapsed = 0
    if (rate === this.shown) return null
    return (this.shown = rate)
  }
}
