import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { EventHub } from '../src/events'

/** An app with one stream route whose session check is `stillValid`; `opened` and `closed` count
 *  the open and close hooks, and `sizeAtOpen` is the hub's size when `onOpen` ran. */
function streamApp(stillValid: () => boolean | Promise<boolean>) {
  const hub = new EventHub()
  const app = new Hono()
  const hooks = { opened: 0, closed: 0, sizeAtOpen: -1 }
  app.get('/events', (c) =>
    hub.stream(c, {
      checkMs: 10,
      stillValid,
      onOpen: () => {
        hooks.opened++
        hooks.sizeAtOpen = hub.size
      },
      onClose: () => hooks.closed++,
    }),
  )
  return { app, hub, hooks }
}

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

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

  it('runs onOpen once, after subscribing, and onClose once when the browser goes', async () => {
    const { app, hub, hooks } = streamApp(() => true)
    const reader = (await app.request('/events')).body!.getReader()
    await reader.read()
    expect(hooks).toEqual({ opened: 1, closed: 0, sizeAtOpen: 1 })
    await reader.cancel()
    await tick()
    expect(hooks.closed).toBe(1)
    expect(hub.size).toBe(0)
  })

  it('runs onClose once when the session check fails', async () => {
    let valid = true
    const { app, hub, hooks } = streamApp(() => valid)
    const reader = (await app.request('/events')).body!.getReader()
    await reader.read()
    valid = false
    expect((await reader.read()).done).toBe(true)
    await tick()
    expect(hooks).toMatchObject({ opened: 1, closed: 1 })
    expect(hub.size).toBe(0)
  })

  it('sends what onOpen publishes as the stream’s first event', async () => {
    const hub = new EventHub()
    const app = new Hono()
    app.get('/events', (c) =>
      hub.stream(c, { onOpen: () => hub.publish({ type: 'presence.changed', people: [{ name: 'tom', website: true, runner: false }] }) }),
    )
    const reader = (await app.request('/events')).body!.getReader()
    let text = ''
    while (!text.includes('event: ')) text += new TextDecoder().decode((await reader.read()).value)
    expect(text).toMatch(/^: connected\n\nevent: presence\.changed\n/)
    await reader.cancel()
  })
})
