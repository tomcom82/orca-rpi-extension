// The SSE hub: routes publish after each write; every open /api/events stream receives it.
import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { GalaxyEvent } from '@protocol'

type Listener = (event: GalaxyEvent) => void

export class EventHub {
  private readonly listeners = new Set<Listener>()

  publish(event: GalaxyEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  get size(): number {
    return this.listeners.size
  }

  /** The `GET /api/events` response: one SSE message per event, a comment every `pingMs`. */
  stream(c: Context, pingMs = 25_000): Response {
    return streamSSE(c, async (stream) => {
      const pending: GalaxyEvent[] = []
      let wake: (() => void) | null = null
      const off = this.subscribe((event) => {
        pending.push(event)
        wake?.()
      })
      stream.onAbort(() => {
        off()
        wake?.()
      })
      try {
        await stream.write(': connected\n\n')
        while (!stream.aborted) {
          let event: GalaxyEvent | undefined
          while ((event = pending.shift())) {
            await stream.writeSSE({ event: event.type, data: JSON.stringify(event) })
          }
          const woken = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), pingMs)
            wake = () => {
              clearTimeout(timer)
              resolve(true)
            }
          })
          wake = null
          if (!woken && !stream.aborted) await stream.write(': ping\n\n')
        }
      } finally {
        off()
      }
    })
  }
}
