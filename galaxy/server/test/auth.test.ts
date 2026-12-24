import { describe, expect, it } from 'vitest'
import { SESSION_MAX_AGE_S } from '../src/auth'
import { keyRecordKey, keyRevokedKey } from '../src/galaxy-index'
import {
  ALICE_KEY,
  TOM_KEY,
  json,
  keyRecord,
  keysUnder,
  login,
  postLogin,
  putDoc,
  putTask,
  runnerHeaders,
  seededStore,
  setup,
  taskState,
  webRequest,
} from './helpers'

describe('runner auth', () => {
  it('answers 426 without the protocol header', async () => {
    const { app } = await setup()
    const res = await app.request('/api/tasks/t1', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOM_KEY}` },
      body: JSON.stringify(taskState()),
    })
    expect(res.status).toBe(426)
  })

  it('answers 426 for another protocol version', async () => {
    const { app } = await setup()
    const res = await app.request('/api/tasks/t1', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOM_KEY}`, 'X-Galaxy-Protocol': '2' },
      body: JSON.stringify(taskState()),
    })
    expect(res.status).toBe(426)
  })

  it('answers 401 without a key or for a wrong key', async () => {
    const { app } = await setup()
    const none = await app.request('/api/tasks/t1', {
      method: 'PUT',
      headers: { 'X-Galaxy-Protocol': '1' },
      body: JSON.stringify(taskState()),
    })
    expect(none.status).toBe(401)
    expect((await putTask(app, 't1', taskState(), 'rpi_live_wrong')).status).toBe(401)
  })

  it('answers 401 for a revoked key', async () => {
    const { app } = await setup(seededStore({ [keyRevokedKey('k-tom')]: '{}' }))
    expect((await putTask(app, 't1')).status).toBe(401)
    expect((await putTask(app, 't2', taskState(), ALICE_KEY)).status).toBe(201)
  })

  it('takes the owner from the key, not from the body', async () => {
    const { app } = await setup()
    const res = await putTask(app, 't1', { ...taskState(), owner: 'mallory', createdAt: '1999-01-01T00:00:00Z' })
    expect(res.status).toBe(201)
    const task = await json(res)
    expect(task.owner).toBe('tom')
    expect(task.createdAt).toBe('2026-12-21T10:00:00.000Z')
  })

  it('accepts a key created after the server started', async () => {
    const { app, store } = await setup()
    await store.put(keyRecordKey('k-bob'), JSON.stringify(keyRecord('k-bob', 'bob', 'rpi_live_bob')), 'application/json')
    const res = await putTask(app, 't1', taskState(), 'rpi_live_bob')
    expect(res.status).toBe(201)
    expect((await json(res)).owner).toBe('bob')
  })

})

describe('website auth', () => {
  const PRD = '04-prd-3d-artifact-viewer.md'
  const jsonBody = (body: unknown): RequestInit => ({
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  /** Every website route, as [method, path, init]. */
  const WEB_ROUTES: [string, string, RequestInit][] = [
    ['GET', '/api/galaxy', {}],
    ['GET', `/api/tasks/t1/docs/${PRD}`, {}],
    ['GET', '/api/tasks/t1/comments', {}],
    ['POST', '/api/tasks/t1/comments', jsonBody({ doc: PRD, paragraphLine: 1, text: 'x' })],
    ['PATCH', '/api/tasks/t1/comments/id-1', jsonBody({ text: 'y' })],
    ['DELETE', '/api/tasks/t1/comments/id-1', {}],
    ['POST', '/api/tasks/t1/reviews', jsonBody({ doc: PRD })],
    ['POST', '/api/tasks/t1/starts', jsonBody({ phase: 'tdd' })],
    ['GET', '/api/events', {}],
  ]

  async function withTask() {
    const ctx = await setup()
    await putTask(ctx.app, 't1', taskState({ docs: [PRD] }))
    await putDoc(ctx.app, 't1', PRD, '# PRD')
    return ctx
  }

  it('answers 401 on every website route without a session, and changes nothing', async () => {
    const { app, store } = await withTask()
    for (const [method, path, init] of WEB_ROUTES) {
      const res = await app.request(path, { ...init, method })
      expect(res.status, `${method} ${path}`).toBe(401)
      expect(await res.json(), `${method} ${path}`).toEqual({ error: 'not signed in' })
    }
    expect(await keysUnder(store, 'tasks/t1/comments/')).toEqual([])
    expect(await keysUnder(store, 'tasks/t1/starts/')).toEqual([])
  })

  it('answers 401 for a tampered or expired session', async () => {
    const { app, advance } = await withTask()
    const cookie = await login(app)
    expect((await app.request('/api/galaxy', { headers: { Cookie: `${cookie}x` } })).status).toBe(401)
    advance(SESSION_MAX_AGE_S * 1000)
    expect((await app.request('/api/galaxy', { headers: { Cookie: cookie } })).status).toBe(401)
  })

  it('answers 401 once the key is revoked', async () => {
    const { app, deps, store } = await withTask()
    const cookie = await login(app)
    expect((await webRequest(app, '/api/galaxy', {}, cookie)).status).toBe(200)
    await store.put(keyRevokedKey('k-tom'), '{}', 'application/json')
    await deps.index.reloadKeys(store)
    expect((await webRequest(app, '/api/galaxy', {}, cookie)).status).toBe(401)
  })

  it('serves the website routes with a session', async () => {
    const { app } = await withTask()
    expect((await webRequest(app, '/api/galaxy')).status).toBe(200)
    expect((await webRequest(app, `/api/tasks/t1/docs/${PRD}`)).status).toBe(200)
    const posted = await webRequest(app, '/api/tasks/t1/comments', { method: 'POST', ...jsonBody({ doc: PRD, paragraphLine: 1, text: 'x' }) })
    expect(posted.status).toBe(201)
  })

  it('keeps the runner and sign-in routes free of the website guard', async () => {
    const { app } = await withTask()
    // No cookie: the runner routes answer with their own auth, sign-in works.
    expect((await app.request('/api/me', { headers: runnerHeaders() })).status).toBe(200)
    expect((await putTask(app, 't2')).status).toBe(201)
    expect((await app.request('/api/inbox', { headers: runnerHeaders() })).status).toBe(200)
    expect((await app.request('/api/starts', { headers: runnerHeaders() })).status).toBe(200)
    expect((await app.request('/api/session')).status).toBe(401)
    expect((await postLogin(app, TOM_KEY)).status).toBe(200)
    // A runner route without its key still answers as RPI Runner expects, not 'not signed in'.
    expect((await app.request('/api/me')).status).toBe(426)
  })

  it('answers an unknown /api path 404, never 401, so RPI Runner does not read it as a revoked key', async () => {
    const { app } = await setup()
    expect((await app.request('/api/nope')).status).toBe(404)
    expect((await webRequest(app, '/api/nope')).status).toBe(404)
    // A route a newer RPI Runner might call, under a path the website also uses.
    expect((await app.request('/api/tasks/t1/nope', { headers: runnerHeaders() })).status).toBe(404)
  })

  it('refuses a change sent from another site with 403', async () => {
    const { app, store } = await withTask()
    const cookie = await login(app)
    const post = (site: string) =>
      webRequest(
        app,
        '/api/tasks/t1/comments',
        { method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': site }, body: JSON.stringify({ doc: PRD, paragraphLine: 1, text: 'x' }) },
        cookie,
      )
    expect((await post('cross-site')).status).toBe(403)
    expect((await post('same-site')).status).toBe(403)
    expect(await keysUnder(store, 'tasks/t1/comments/')).toEqual([])
    expect((await post('same-origin')).status).toBe(201)
    // Reads are not changes.
    expect((await webRequest(app, '/api/galaxy', { headers: { 'Sec-Fetch-Site': 'cross-site' } }, cookie)).status).toBe(200)
    // Sign-in and sign-out too.
    const crossLogin = await app.request('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body: JSON.stringify({ key: TOM_KEY }),
    })
    expect(crossLogin.status).toBe(403)
    expect((await app.request('/api/logout', { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403)
  })
})
