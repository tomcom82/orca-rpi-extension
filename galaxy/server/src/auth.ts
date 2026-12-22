// Runner requests carry the protocol version and a personal API key; the key's name is the owner.
import { createMiddleware } from 'hono/factory'
import { GALAXY_PROTOCOL, PROTOCOL_HEADER } from '@protocol'
import { sha256, type GalaxyIndex } from './galaxy-index'
import type { BlobStore } from './store'

export type RunnerEnv = { Variables: { owner: string } }

/** How often an unknown key may trigger a re-read of keys/ (keys made by the CLI after start). */
const RELOAD_EVERY_MS = 1_000

export function runnerAuth(store: BlobStore, index: GalaxyIndex) {
  let lastReload = 0
  return createMiddleware<RunnerEnv>(async (c, next) => {
    if (c.req.header(PROTOCOL_HEADER) !== String(GALAXY_PROTOCOL)) {
      return c.json({ error: `send ${PROTOCOL_HEADER}: ${GALAXY_PROTOCOL}` }, 426)
    }
    const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '')
    if (!match) return c.json({ error: 'missing API key' }, 401)
    const hash = sha256(match[1]!)
    let owner = index.ownerOf(hash)
    if (!owner && Date.now() - lastReload >= RELOAD_EVERY_MS) {
      lastReload = Date.now()
      await index.reloadKeys(store)
      owner = index.ownerOf(hash)
    }
    if (!owner) return c.json({ error: 'unknown or revoked API key' }, 401)
    c.set('owner', owner)
    await next()
  })
}
