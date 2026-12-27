// Starts the galaxy server: S3 store from the environment, index rebuilt from it, HTTP on PORT.
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { createApp } from './app'
import { EventHub } from './events'
import { GalaxyIndex } from './galaxy-index'
import { Presence, SWEEP_MS } from './presence'
import { ensureBucket, s3ConfigFromEnv, s3Store } from './store'

/** Keys created or revoked with `galaxy keys` reach the running server within this time. */
const KEY_RELOAD_MS = 15_000

const port = Number(process.env.PORT || 8787)
// Signs the website's session cookie; from galaxy/.env, so sessions survive a restart.
const sessionSecret = process.env.SESSION_SECRET
if (!sessionSecret) {
  console.error('galaxy: set SESSION_SECRET in galaxy/.env (for example: openssl rand -base64 32)')
  process.exit(1)
}
// Behind TLS only: a Secure cookie is never sent over plain HTTP.
const sessionSecure = process.env.SESSION_SECURE === '1'
const config = s3ConfigFromEnv()
await waitForBucket()
const store = s3Store(config)
const index = await GalaxyIndex.load(store)
const webRoot = process.env.WEB_ROOT || fileURLToPath(new URL('../../web/dist', import.meta.url))
const docsRoot = process.env.DOCS_ROOT || fileURLToPath(new URL('../../docs/dist', import.meta.url))

const events = new EventHub()
const now = () => new Date()
const presence = new Presence(events, now)
const app = createApp({
  store,
  index,
  events,
  presence,
  now,
  newId: () => randomUUID(),
  session: { secret: sessionSecret, secure: sessionSecure },
  webRoot,
  docsRoot,
})

setInterval(() => {
  index.reloadKeys(store).catch((error) => console.error('galaxy: reloading keys failed', error))
}, KEY_RELOAD_MS).unref()
// Runners that stopped polling drop out of everyone's header.
setInterval(() => presence.sweep(), SWEEP_MS).unref()

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(
    `galaxy: listening on http://localhost:${info.port} · bucket ${config.bucket} at ${config.endpoint ?? 'AWS'} · ` +
      `${index.openTasks().length} open tasks, ${index.keyList().filter((k) => !k.revoked).length} keys`,
  )
})

/** The local S3 container may still be starting: retry for up to 30 s, then give up. */
async function waitForBucket(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await ensureBucket(config)
      return
    } catch (error) {
      if (attempt >= 30) throw error
      if (attempt === 1) console.log(`galaxy: waiting for S3 at ${config.endpoint ?? 'AWS'}…`)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close()
    process.exit(0)
  })
}
