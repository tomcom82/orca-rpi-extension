import { describe, expect, it } from 'vitest'
import { keyRecordKey } from '../src/galaxy-index'
import { RUNNER_WINDOW_MS } from '../src/presence'
import { ALICE_KEY, getInbox, keyRecord, login, runnerHeaders, seededStore, setup, webRequest } from './helpers'

const TOM_LAPTOP_KEY = 'rpi_live_tom-laptop-secret'

describe('Presence: website streams', () => {
  it('publishes on every open, even when nobody new connected', async () => {
    const { deps, presence } = await setup()
    deps.presence.open('tom')
    expect(presence).toEqual([{ type: 'presence.changed', people: [{ name: 'tom', website: true, runner: false }] }])
    // A second tab: the list is the same, but the new stream still needs it.
    deps.presence.open('tom')
    expect(presence).toHaveLength(2)
    expect(presence[1]!.people).toEqual([{ name: 'tom', website: true, runner: false }])
  })

  it('publishes nothing when one of several tabs closes, and the list once the last goes', async () => {
    const { deps, presence } = await setup()
    deps.presence.open('tom')
    deps.presence.open('alice')
    deps.presence.open('alice')
    presence.length = 0

    deps.presence.close('alice')
    expect(presence).toEqual([])
    expect(deps.presence.list().map((p) => p.name)).toEqual(['alice', 'tom'])

    deps.presence.close('alice')
    expect(presence).toEqual([{ type: 'presence.changed', people: [{ name: 'tom', website: true, runner: false }] }])
    // A close for someone with nothing open changes nothing.
    deps.presence.close('alice')
    expect(presence).toHaveLength(1)
  })

  it('merges two keys with the same name into one entry', async () => {
    const store = seededStore({ [keyRecordKey('k-tom-2')]: JSON.stringify(keyRecord('k-tom-2', 'tom', TOM_LAPTOP_KEY)) })
    const { app, deps } = await setup(store)
    const desk = new AbortController()
    const laptop = new AbortController()
    const a = (await webRequest(app, '/api/events', { signal: desk.signal })).body!.getReader()
    const b = (await webRequest(app, '/api/events', { signal: laptop.signal }, await login(app, TOM_LAPTOP_KEY))).body!.getReader()
    await a.read()
    await b.read()
    expect(deps.presence.list()).toEqual([{ name: 'tom', website: true, runner: false }])
    await a.cancel()
    await b.cancel()
    desk.abort()
    laptop.abort()
  })
})

describe('Presence: RPI Runner calls', () => {
  it('marks a runner syncing on its first call, and publishes nothing for the next within the window', async () => {
    const { app, presence } = await setup()
    expect((await getInbox(app, ALICE_KEY)).status).toBe(200)
    expect(presence).toEqual([{ type: 'presence.changed', people: [{ name: 'alice', website: false, runner: true }] }])
    expect((await getInbox(app, ALICE_KEY)).status).toBe(200)
    expect(presence).toHaveLength(1)
  })

  it('drops a runner silent for 30 s on the next sweep, and only then publishes', async () => {
    const { app, deps, presence, advance } = await setup()
    await getInbox(app, ALICE_KEY)
    advance(RUNNER_WINDOW_MS - 1_000)
    deps.presence.sweep()
    expect(presence).toHaveLength(1)
    expect(deps.presence.list().map((p) => p.name)).toEqual(['alice'])

    advance(2_000)
    deps.presence.sweep()
    expect(presence.at(-1)).toEqual({ type: 'presence.changed', people: [] })
    expect(presence).toHaveLength(2)
    // Nothing left to drop: a second sweep is quiet.
    deps.presence.sweep()
    expect(presence).toHaveLength(2)
  })

  it('counts a runner again once it calls after going silent', async () => {
    const { app, presence, advance } = await setup()
    await getInbox(app, ALICE_KEY)
    advance(31_000)
    await getInbox(app, ALICE_KEY)
    expect(presence).toHaveLength(2)
    expect(presence[1]!.people).toEqual([{ name: 'alice', website: false, runner: true }])
  })

  it('never counts a refused key', async () => {
    const { app, deps, presence } = await setup()
    expect((await getInbox(app, 'rpi_live_wrong')).status).toBe(401)
    expect((await app.request('/api/inbox', { headers: { Authorization: `Bearer ${ALICE_KEY}` } })).status).toBe(426)
    expect((await app.request('/api/inbox', { headers: runnerHeaders('') })).status).toBe(401)
    expect(presence).toEqual([])
    expect(deps.presence.list()).toEqual([])
  })

  it('shows website and runner for one name as one entry with both flags', async () => {
    const { app, deps, presence } = await setup()
    deps.presence.open('alice')
    await getInbox(app, ALICE_KEY)
    expect(deps.presence.list()).toEqual([{ name: 'alice', website: true, runner: true }])
    expect(presence.at(-1)!.people).toEqual([{ name: 'alice', website: true, runner: true }])
    deps.presence.close('alice')
    expect(presence.at(-1)!.people).toEqual([{ name: 'alice', website: false, runner: true }])
  })
})
