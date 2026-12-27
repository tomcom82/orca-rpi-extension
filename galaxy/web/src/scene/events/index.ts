// Plays sky events: a random one now and then (director.ts), or the one asked for from the menu.
// An event asked for in the wrong view waits until the scene has flown to the right one.
import { skyEventView, type SkyEventId, type SkyView } from '../../skyEvents'
import { Director } from './director'
import { comet, coreJets, blackHole, meteorShower, nebulaStorm, nova, orbVisit, pulsar, starBirth } from './galaxyEvents'
import type { EventContext, EventMaker, SkyEvent } from './kit'
import { asteroids, meteorStrike, solarStorm, sungrazer } from './systemEvents'

export const MAKERS: Record<SkyEventId, EventMaker> = {
  comet,
  orb: orbVisit,
  'nebula-storm': nebulaStorm,
  nova,
  pulsar,
  'core-jets': coreJets,
  'star-birth': starBirth,
  'black-hole': blackHole,
  'meteor-shower': meteorShower,
  'solar-storm': solarStorm,
  sungrazer,
  'meteor-strike': meteorStrike,
  asteroids,
}

/** What the scene tells the events each frame. */
export type Moment = {
  /** The view on screen once the camera has settled in it; null while flying between views, in
   *  the planet view or the flyby. */
  view: SkyView | null
  /** No random events now (reader open, tab hidden, reduced motion). */
  quiet: boolean
}

export class SkyEvents {
  private readonly director = new Director()
  private readonly playing: { id: SkyEventId; event: SkyEvent }[] = []
  private waiting: SkyEventId | null = null

  constructor(private readonly context: () => EventContext) {}

  /** Plays `id` as soon as its view is on screen. */
  request(id: SkyEventId): void {
    this.waiting = id
  }

  /** Which event is waiting for its view, if any. */
  get pending(): SkyEventId | null {
    return this.waiting
  }

  update(t: number, moment: Moment): void {
    if (this.waiting && moment.view === skyEventView(this.waiting)) {
      this.start(this.waiting, t)
      this.waiting = null
    }
    const random = this.director.tick(t, { view: moment.view, quiet: moment.quiet, busy: this.playing.length > 0 })
    if (random) this.start(random, t)
    for (let i = this.playing.length - 1; i >= 0; i--) {
      const { event } = this.playing[i]!
      if (event.update(t)) continue
      event.dispose()
      this.playing.splice(i, 1)
    }
  }

  /** Ends every playing event at once (leaving the view they belong to, or the page). */
  stopAll(view?: SkyView): void {
    for (let i = this.playing.length - 1; i >= 0; i--) {
      if (view && skyEventView(this.playing[i]!.id) !== view) continue
      this.playing[i]!.event.dispose()
      this.playing.splice(i, 1)
    }
  }

  private start(id: SkyEventId, t: number): void {
    const event = MAKERS[id](this.context(), t)
    if (event) this.playing.push({ id, event })
  }
}
