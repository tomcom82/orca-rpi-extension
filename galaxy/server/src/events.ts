// The SSE hub: routes publish after each write; every open /api/events stream receives it.
import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { GalaxyEvent } from '@protocol'

type Listener = (event: GalaxyEvent) => void

export type StreamOptions = {
  /** How often an idle stream sends a comment, so proxies keep it open. */
  pingMs?: number
  /** How often `stillValid` is asked. */
  checkMs?: number
  /** Whether the caller may still receive events; false ends the stream. */
  stillValid?: () => boolean | Promise<boolean>
  /** Runs once the stream is subscribed, so whatever it publishes is the stream's first message. */
  onOpen?: () => void
  /** Runs once when the stream ends: closed by the browser, or by a failed `stillValid`. */
  onClose?: () => void
}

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

  /** The `GET /api/events` response: one SSE message per event, a comment every `pingMs`. When
   *  `stillValid` answers false (checked every `checkMs`), the stream ends: the browser reconnects,
   *  gets a 401 and shows the login card, so a revoked key or an expired session does not keep an
   *  open page fed. */
  stream(c: Context, { pingMs = 25_000, checkMs = 5_000, stillValid, onOpen, onClose }: StreamOptions = {}): Response {
    return streamSSE(c, async (stream) => {
      const pending: GalaxyEvent[] = []
      let wake: (() => void) | null = null
      const off = this.subscribe((event) => {
        pending.push(event)
        wake?.()
      })
      // Both an abort and the loop's end land here; `onClose` must run once.
      let ended = false
      const end = () => {
        if (ended) return
        ended = true
        off()
        onClose?.()
      }
      stream.onAbort(() => {
        end()
        wake?.()
      })
      onOpen?.()
      const check = stillValid
        ? setInterval(() => {
            // A check that throws ends this stream, never the server (an unhandled rejection would).
            void Promise.resolve()
              .then(stillValid)
              .then(
                (valid) => valid,
                () => false,
              )
              .then((valid) => {
                if (!valid && !stream.aborted) stream.abort()
              })
          }, checkMs)
        : undefined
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
        clearInterval(check)
        end()
      }
    })
  }
}
