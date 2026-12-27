// Who calls. RPI Runner sends the protocol version and a personal API key on every request; the
// key's name is the owner. The website signs in once with the same key and then carries a signed
// session cookie (see routes-session.ts).
import type { Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import { GALAXY_PROTOCOL, PROTOCOL_HEADER } from '@protocol'
import type { Deps } from './app'
import { sha256, type GalaxyIndex, type KeyRecord } from './galaxy-index'
import type { BlobStore } from './store'

export type RunnerEnv = { Variables: { owner: string } }

/** How often an unknown key may trigger a re-read of keys/ (keys made by the CLI after start). */
const RELOAD_EVERY_MS = 1_000

/** One lookup per index, so RPI Runner and website logins share the once-per-second reload. */
const lookups = new WeakMap<GalaxyIndex, (key: string) => Promise<KeyRecord | null>>()

/** The live key record of a personal API key. An unknown key re-reads keys/ at most once per
 *  second, so a key made with `galaxy keys` after start works at once. */
export function keyLookup(store: BlobStore, index: GalaxyIndex): (key: string) => Promise<KeyRecord | null> {
  const known = lookups.get(index)
  if (known) return known
  let lastReload = 0
  const lookup = async (key: string) => {
    const hash = sha256(key)
    let record = index.keyOf(hash)
    if (!record && Date.now() - lastReload >= RELOAD_EVERY_MS) {
      lastReload = Date.now()
      await index.reloadKeys(store)
      record = index.keyOf(hash)
    }
    return record
  }
  lookups.set(index, lookup)
  return lookup
}

/** `onSeen` hears the owner of every call whose key is accepted; a refused key never reaches it. */
export function runnerAuth(store: BlobStore, index: GalaxyIndex, onSeen: (owner: string) => void = () => {}) {
  const lookup = keyLookup(store, index)
  return createMiddleware<RunnerEnv>(async (c, next) => {
    if (c.req.header(PROTOCOL_HEADER) !== String(GALAXY_PROTOCOL)) {
      return c.json({ error: `send ${PROTOCOL_HEADER}: ${GALAXY_PROTOCOL}` }, 426)
    }
    const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '')
    if (!match) return c.json({ error: 'missing API key' }, 401)
    const record = await lookup(match[1]!)
    if (!record) return c.json({ error: 'unknown or revoked API key' }, 401)
    c.set('owner', record.name)
    onSeen(record.name)
    await next()
  })
}

// ---------- website sessions ----------

/** The website's session: a signed cookie, no server-side store. */
export const SESSION_COOKIE = 'galaxy_session'
/** A session lasts this long from login; it is not renewed. */
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60

/** How the server signs and sends the session cookie. */
export type SessionConfig = {
  /** SESSION_SECRET from galaxy/.env: sessions survive a restart. */
  secret: string
  /** SESSION_SECURE=1 behind TLS: the cookie is sent over HTTPS only. */
  secure: boolean
  /** How often an open /api/events stream checks its session again (default 5 s). */
  checkMs?: number
}

export type Session = { keyId: string; name: string }

/** Signs the person in: the cookie names the key, so revoking it ends the session. */
export async function startSession(c: Context, { session, now }: Deps, key: KeyRecord): Promise<void> {
  const exp = now().getTime() + SESSION_MAX_AGE_S * 1000
  const value = JSON.stringify({ keyId: key.keyId, name: key.name, exp })
  await setSignedCookie(c, SESSION_COOKIE, value, session.secret, {
    httpOnly: true,
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_MAX_AGE_S,
    secure: session.secure,
  })
}

/** The request's session, or null when there is none, it is tampered with or expired, or its key
 *  was revoked. */
export async function readSession(c: Context, { session, index, now }: Deps): Promise<Session | null> {
  const value = await getSignedCookie(c, session.secret, SESSION_COOKIE)
  if (!value) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return null
  }
  const { keyId, name, exp } = (parsed ?? {}) as { keyId?: unknown; name?: unknown; exp?: unknown }
  if (typeof keyId !== 'string' || typeof name !== 'string' || typeof exp !== 'number') return null
  if (exp <= now().getTime() || !index.isLive(keyId)) return null
  return { keyId, name }
}

/** Signs the person out. */
export function endSession(c: Context, { session }: Deps): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: session.secure })
}

export type WebEnv = { Variables: { person: string } }

/** The website's routes: a valid session, or 401. The key name becomes `person`. */
export function webAuth(deps: Deps) {
  return createMiddleware<WebEnv>(async (c, next) => {
    const session = await readSession(c, deps)
    if (!session) return c.json({ error: 'not signed in' }, 401)
    c.set('person', session.name)
    await next()
  })
}

/** Methods that change something. */
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Refuses a change sent from another site. It reads Sec-Fetch-Site, not Origin: the Vite dev proxy
 *  rewrites the host, so in dev Origin (5173) never matches the host (8787). A client that sends no
 *  Sec-Fetch-Site (curl, scripts) is let through; the session cookie still has to be valid. */
export const sameOrigin = createMiddleware(async (c, next) => {
  const site = c.req.header('Sec-Fetch-Site')
  if (UNSAFE_METHODS.has(c.req.method) && site !== undefined && site !== 'same-origin' && site !== 'none') {
    return c.json({ error: 'cross-site request refused' }, 403)
  }
  await next()
})
