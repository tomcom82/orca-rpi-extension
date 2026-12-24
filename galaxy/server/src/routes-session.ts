// The website's sign-in: a personal API key, the same one RPI Runner uses, is swapped for a signed
// session cookie. Mounted after the runner routes and before the website routes.
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { SessionView } from '@protocol'
import type { Deps } from './app'
import { endSession, keyLookup, readSession, sameOrigin, startSession } from './auth'

export function sessionRoutes(deps: Deps): Hono {
  const r = new Hono()
  const lookup = keyLookup(deps.store, deps.index)
  const limit = bodyLimit({
    maxSize: 4 * 1024,
    onError: (c) => c.json({ error: 'body too large' }, 413),
  })

  // Per route, not r.use('*'): mounted under /api, a wildcard would also run for the website's routes.
  r.post('/login', sameOrigin, limit, async (c) => {
    const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null
    const key = typeof body?.key === 'string' ? body.key.trim() : ''
    if (!key) return c.json({ error: 'missing key' }, 400)
    const record = await lookup(key)
    if (!record) return c.json({ error: 'unknown or revoked API key' }, 401)
    await startSession(c, deps, record)
    return c.json({ name: record.name } satisfies SessionView, 200)
  })

  r.post('/logout', sameOrigin, (c) => {
    endSession(c, deps)
    return c.body(null, 204)
  })

  r.get('/session', async (c) => {
    const session = await readSession(c, deps)
    if (!session) return c.json({ error: 'not signed in' }, 401)
    return c.json({ name: session.name } satisfies SessionView, 200)
  })

  return r
}
