import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { EventHub } from '../src/events'

/** An app with one stream route whose session check is `stillValid`. */
function streamApp(stillValid: () => boolean | Promise<boolean>) {
  const hub = new EventHub()
  const app = new Hono()
  app.get('/events', (c) => hub.stream(c, { checkMs: 10, stillValid }))
  return { app, hub }
}

describe('EventHub.stream', () => {
  it('ends the stream, not the server, when its session check throws', async () => {
    const { app, hub } = streamApp(async () => {
      throw new Error('store unreachable')
    })
    const reader = (await app.request('/events')).body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(': connected')
    expect((await reader.read()).done).toBe(true)
    expect(hub.size).toBe(0)
  })

  it('keeps the stream open while the check passes', async () => {
    const { app, hub } = streamApp(() => true)
    const reader = (await app.request('/events')).body!.getReader()
    await reader.read()
    await new Promise((resolve) => setTimeout(resolve, 50))
    hub.publish({ type: 'task.closed', taskId: 't1', project: 'p', closedAt: '2026-12-21T10:00:00.000Z' })
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: task.closed')
    await reader.cancel()
  })
})
