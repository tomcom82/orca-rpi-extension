// The galaxy server as a Hono app over injected dependencies, so tests need neither MinIO nor a port.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Hono, type Context } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import type { SessionConfig } from './auth'
import type { EventHub } from './events'
import type { GalaxyIndex } from './galaxy-index'
import { runnerRoutes } from './routes-runner'
import { sessionRoutes } from './routes-session'
import type { BlobStore } from './store'
import { webRoutes } from './routes-web'

export type Deps = {
  store: BlobStore
  index: GalaxyIndex
  events: EventHub
  /** Fixed in tests. */
  now: () => Date
  /** Predictable in tests. */
  newId: () => string
  /** Signs the website's session cookie; a fixed secret in tests. */
  session: SessionConfig
  /** The built website (galaxy/web/dist), served on the same origin as the API when it exists. */
  webRoot?: string
}

export function createApp(deps: Deps): Hono {
  const app = new Hono()
  // Order matters: runner routes, then sign-in, then the website's routes, whose /api/* session guard
  // must not run for the first two (RPI Runner and the login form carry no session).
  app.route('/api', runnerRoutes(deps))
  app.route('/api', sessionRoutes(deps))
  app.route('/api', webRoutes(deps))
  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404))
  app.onError((error, c) => {
    console.error(error)
    return c.json({ error: 'internal error' }, 500)
  })

  const webRoot = deps.webRoot
  if (webRoot && existsSync(webRoot)) {
    // Built files carry a content hash in their name, so they never change; the page that names
    // them must be asked for again each time, or a browser keeps running the previous build.
    const onFound = (path: string, c: Context) => {
      c.header('Cache-Control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
    }
    app.use('/*', serveStatic({ root: webRoot, onFound }))
    // Client-side views fall back to the single page.
    app.get('/*', serveStatic({ path: join(webRoot, 'index.html'), onFound }))
  }
  return app
}
