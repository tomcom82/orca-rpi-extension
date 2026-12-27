// When the next random sky event plays, and which. Pure logic: the scene tells it the time and the
// situation each frame and plays what it answers.
//
// - A random gap of GAP seconds between events, counted from when the last one ended.
// - Each view has its own deck, shuffled; when a deck runs out it is shuffled again, never starting
//   with the event that just played. So every event comes round, and none twice in a row.
// - No random events while it is quiet (the flyby, the reader open, a hidden tab, reduced motion),
//   while one is still playing, or outside the galaxy and system views. The clock restarts after.
import { SKY_EVENTS, type SkyEventId, type SkyView } from '../../skyEvents'

/** Seconds between random events: at least the first, at most the first plus the second. */
export const GAP = [45, 45] as const

export type Situation = {
  /** Which kind of event fits what is on screen; null: none (the planet view, a page in between). */
  view: SkyView | null
  /** Nothing random now. */
  quiet: boolean
  /** An event is still playing. */
  busy: boolean
}

export class Director {
  private next: number | null = null
  private readonly decks: Record<SkyView, SkyEventId[]> = { galaxy: [], system: [] }
  private last: SkyEventId | null = null

  constructor(private readonly random: () => number = Math.random) {}

  /** The event to play at `t` seconds, or null. */
  tick(t: number, situation: Situation): SkyEventId | null {
    if (situation.quiet || situation.view === null || situation.busy) {
      // Count the gap from when it is allowed again (or when the playing event ends).
      this.next = null
      return null
    }
    if (this.next === null) {
      this.next = t + this.gap()
      return null
    }
    if (t < this.next) return null
    this.next = null
    return this.draw(situation.view)
  }

  /** The next event from `view`'s deck, reshuffling it when empty. */
  draw(view: SkyView): SkyEventId {
    const deck = this.decks[view]
    if (deck.length === 0) {
      deck.push(...this.shuffled(view))
      // Never the one that just played first.
      if (deck.length > 1 && deck[deck.length - 1] === this.last) deck.unshift(deck.pop()!)
    }
    const id = deck.pop()!
    this.last = id
    return id
  }

  private gap(): number {
    return GAP[0] + this.random() * GAP[1]
  }

  private shuffled(view: SkyView): SkyEventId[] {
    const ids: SkyEventId[] = SKY_EVENTS.filter((e) => e.view === view).map((e) => e.id)
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1))
      ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    }
    return ids
  }
}
