import { describe, expect, it } from 'vitest'
import { SESSION_MAX_AGE_S } from '../src/auth'
import { keyRecordKey, keyRevokedKey } from '../src/galaxy-index'
import { ALICE_KEY, TOM_KEY, json, keyRecord, login, postLogin, setup } from './helpers'

type App = Awaited<ReturnType<typeof setup>>['app']

const session = (app: App, cookie?: string) => app.request('/api/session', { headers: cookie ? { Cookie: cookie } : {} })

describe('website sign-in', () => {
  it('swaps a personal API key for a session cookie', async () => {
    const { app } = await setup()
    const res = await postLogin(app, TOM_KEY)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ name: 'tom' })
    const cookie = res.headers.get('Set-Cookie') ?? ''
    expect(cookie).toMatch(/^galaxy_session=/)
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain(`Max-Age=${SESSION_MAX_AGE_S}`)
    expect(cookie).not.toContain('Secure')
  })

  it('marks the cookie Secure when the server runs behind TLS', async () => {
    const { app } = await setup(undefined, { secure: true })
    const res = await postLogin(app, TOM_KEY)
    expect(res.headers.get('Set-Cookie')).toContain('Secure')
  })

  it('refuses a wrong or missing key', async () => {
    const { app } = await setup()
    const wrong = await postLogin(app, 'rpi_live_wrong')
    expect(wrong.status).toBe(401)
    expect(await json(wrong)).toEqual({ error: 'unknown or revoked API key' })
    expect(wrong.headers.get('Set-Cookie')).toBeNull()
    const missing = await postLogin(app, '')
    expect(missing.status).toBe(400)
    expect(await json(missing)).toEqual({ error: 'missing key' })
    expect((await postLogin(app, 42)).status).toBe(400)
    const notJson = await app.request('/api/login', { method: 'POST', body: 'nope' })
    expect(notJson.status).toBe(400)
  })

  it('names the person signed in, and nobody without a cookie', async () => {
    const { app } = await setup()
    const res = await session(app, await login(app))
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ name: 'tom' })
    expect((await json(await session(app, await login(app, ALICE_KEY))))).toEqual({ name: 'alice' })

    const none = await session(app)
    expect(none.status).toBe(401)
    expect(await json(none)).toEqual({ error: 'not signed in' })
  })

  it('refuses a tampered cookie', async () => {
    const { app } = await setup()
    const cookie = await login(app)
    const [name, value] = cookie.split('=', 2) as [string, string]
    const json = decodeURIComponent(value.slice(0, value.lastIndexOf('.')))
    const signature = value.slice(value.lastIndexOf('.'))
    const forged = encodeURIComponent(json.replace('"tom"', '"alice"')) + signature
    expect((await session(app, `${name}=${forged}`)).status).toBe(401)
    expect((await session(app, `${name}=garbage`)).status).toBe(401)
  })

  it('ends the session 30 days after login', async () => {
    const { app, advance } = await setup()
    const cookie = await login(app)
    advance(SESSION_MAX_AGE_S * 1000 - 1)
    expect((await session(app, cookie)).status).toBe(200)
    advance(1)
    expect((await session(app, cookie)).status).toBe(401)
  })

  it('ends the session once the key is revoked', async () => {
    const { app, deps, store } = await setup()
    const cookie = await login(app)
    await store.put(keyRevokedKey('k-tom'), '{}', 'application/json')
    await deps.index.reloadKeys(store)
    expect((await session(app, cookie)).status).toBe(401)
    expect((await postLogin(app, TOM_KEY)).status).toBe(401)
  })

  it('signs out by deleting the cookie', async () => {
    const { app } = await setup()
    const res = await app.request('/api/logout', { method: 'POST', headers: { Cookie: await login(app) } })
    expect(res.status).toBe(204)
    const cleared = res.headers.get('Set-Cookie') ?? ''
    expect(cleared).toMatch(/^galaxy_session=;/)
    expect(cleared).toContain('Max-Age=0')
  })

  it('signs in with a key created after the server started', async () => {
    const { app, store } = await setup()
    await store.put(keyRecordKey('k-bob'), JSON.stringify(keyRecord('k-bob', 'bob', 'rpi_live_bob')), 'application/json')
    const res = await postLogin(app, 'rpi_live_bob')
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ name: 'bob' })
  })

  it('leaves the runner routes as they were', async () => {
    const { app } = await setup()
    // A session cookie is no API key: RPI Runner's routes still want the Bearer key.
    const res = await app.request('/api/me', { headers: { Cookie: await login(app), 'X-Galaxy-Protocol': '1' } })
    expect(res.status).toBe(401)
  })
})
