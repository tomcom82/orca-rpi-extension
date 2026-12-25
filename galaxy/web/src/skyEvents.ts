// Sky events: things that happen in the galaxy now and then for the look of it, never to say
// anything about the work (a supernova, a planet falling into its sun, the yellow ring and the
// worker moon do that). The scene plays one at random every 45 to 90 seconds (scene/events/), and
// the menu beside the Flyby button plays any of them on demand. This module is only the catalog
// and the request, so the overlay can use it without the scene.
import { signal } from '@preact/signals'

/** Where an event plays: over the whole galaxy, or inside the star system in view. */
export type SkyView = 'galaxy' | 'system'

export const SKY_EVENTS = [
  { id: 'comet', name: 'Comet', view: 'galaxy' },
  { id: 'orb', name: 'The orb ship visits', view: 'galaxy' },
  { id: 'nebula-storm', name: 'Nebula storm', view: 'galaxy' },
  { id: 'nova', name: 'Nova', view: 'galaxy' },
  { id: 'pulsar', name: 'Pulsar', view: 'galaxy' },
  { id: 'core-jets', name: 'Core jets', view: 'galaxy' },
  { id: 'star-birth', name: 'Star birth', view: 'galaxy' },
  { id: 'black-hole', name: 'Black hole drifting by', view: 'galaxy' },
  { id: 'meteor-shower', name: 'Meteor shower', view: 'galaxy' },
  { id: 'solar-storm', name: 'Solar storm', view: 'system' },
  { id: 'sungrazer', name: 'Sungrazing comet', view: 'system' },
  { id: 'meteor-strike', name: 'Meteor strike', view: 'system' },
  { id: 'asteroids', name: 'Asteroid swarm', view: 'system' },
] as const satisfies readonly { id: string; name: string; view: SkyView }[]

export type SkyEventId = (typeof SKY_EVENTS)[number]['id']

export const skyEventView = (id: SkyEventId): SkyView => SKY_EVENTS.find((e) => e.id === id)!.view

/** The last event asked for from the menu; `n` counts requests, so asking twice plays twice. */
export const skyEventRequest = signal<{ id: SkyEventId; n: number } | null>(null)

export function requestSkyEvent(id: SkyEventId): void {
  skyEventRequest.value = { id, n: (skyEventRequest.peek()?.n ?? 0) + 1 }
}
