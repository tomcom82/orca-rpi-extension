// Who is connected right now, by key name: kept in memory only (a restart forgets it; browsers
// reconnect at once and runners poll every 10 s). Every change goes out whole as a
// `presence.changed` event.
import type { PresenceView } from '@protocol'
import type { EventHub } from './events'

/** A runner counts as syncing this long after its last call: three missed 10 s polls. */
export const RUNNER_WINDOW_MS = 30_000
/** How often `sweep` runs on the server. */
export const SWEEP_MS = 10_000

export class Presence {
  /** Open `/api/events` streams per name: tabs, and keys that share a name, add up. */
  private readonly streams = new Map<string, number>()
  /** Time (ms) of each name's last runner call. */
  private readonly runnerSeen = new Map<string, number>()

  constructor(
    private readonly events: EventHub,
    private readonly now: () => Date,
  ) {}

  /** A stream opened. Always publishes: the new stream needs the list even when nobody changed. */
  open(name: string): void {
    this.streams.set(name, (this.streams.get(name) ?? 0) + 1)
    this.publish()
  }

  /** A stream closed. Publishes when the person's last stream went. */
  close(name: string): void {
    const count = this.streams.get(name) ?? 0
    if (count > 1) {
      this.streams.set(name, count - 1)
      return
    }
    if (!this.streams.delete(name)) return
    this.publish()
  }

  /** A runner call from `name`. Publishes when their runner flag turns on. */
  seen(name: string): void {
    const wasSyncing = this.runnerSyncing(name)
    this.runnerSeen.set(name, this.now().getTime())
    if (!wasSyncing) this.publish()
  }

  /** Drops runners silent for RUNNER_WINDOW_MS. Publishes when anyone dropped. */
  sweep(): void {
    let dropped = false
    for (const name of [...this.runnerSeen.keys()]) {
      if (this.runnerSyncing(name)) continue
      this.runnerSeen.delete(name)
      dropped = true
    }
    if (dropped) this.publish()
  }

  /** Everyone connected, by name; people with nothing open are left out. */
  list(): PresenceView[] {
    const names = new Set([...this.streams.keys(), ...[...this.runnerSeen.keys()].filter((n) => this.runnerSyncing(n))])
    return [...names]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ name, website: this.streams.has(name), runner: this.runnerSyncing(name) }))
  }

  private runnerSyncing(name: string): boolean {
    const at = this.runnerSeen.get(name)
    return at !== undefined && this.now().getTime() - at < RUNNER_WINDOW_MS
  }

  private publish(): void {
    this.events.publish({ type: 'presence.changed', people: this.list() })
  }
}
