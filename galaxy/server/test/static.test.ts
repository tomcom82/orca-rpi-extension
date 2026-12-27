// The built website and the docs site, served from two static roots on the API's origin.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seededStore, setup } from './helpers'

const GALAXY_PAGE = '<!doctype html><title>galaxy</title>'
const DOCS_HOME = '<!doctype html><title>docs home</title>'
const DOCS_404 = '<!doctype html><title>docs 404</title>'
const PANEL_PAGE = '<!doctype html><title>panel</title>'

let tmp: string
let webRoot: string
let docsRoot: string

async function put(root: string, path: string, text: string) {
  const file = join(root, path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text)
}

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'galaxy-static-'))
  webRoot = join(tmp, 'web')
  docsRoot = join(tmp, 'docs')
  await put(webRoot, 'index.html', GALAXY_PAGE)
  await put(webRoot, 'assets/main-123.js', 'galaxy()')
  await put(docsRoot, 'index.html', DOCS_HOME)
  await put(docsRoot, '404.html', DOCS_404)
  await put(docsRoot, 'runner/panel.html', PANEL_PAGE)
  await put(docsRoot, 'assets/app-abc.js', 'docs()')
})

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true })
})

function withBoth() {
  return setup(seededStore(), { webRoot, docsRoot })
}

describe('docs root', () => {
  it('redirects /docs to /docs/', async () => {
    const { app } = await withBoth()
    const res = await app.request('/docs')
    expect(res.status).toBe(301)
    expect(res.headers.get('Location')).toBe('/docs/')
  })

  it('serves the docs home page at /docs/, never cached', async () => {
    const { app } = await withBoth()
    const res = await app.request('/docs/')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-cache')
    expect(await res.text()).toBe(DOCS_HOME)
  })

  it('serves a page below the docs root', async () => {
    const { app } = await withBoth()
    const res = await app.request('/docs/runner/panel.html')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(PANEL_PAGE)
  })

  it('caches hashed docs assets for good', async () => {
    const { app } = await withBoth()
    const res = await app.request('/docs/assets/app-abc.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')
    expect(await res.text()).toBe('docs()')
  })

  it('answers a missing docs page with the docs 404 page, not the galaxy', async () => {
    const { app } = await withBoth()
    const res = await app.request('/docs/missing.html')
    expect(res.status).toBe(404)
    expect(res.headers.get('Cache-Control')).toBe('no-cache')
    expect(await res.text()).toBe(DOCS_404)
  })
})

describe('galaxy root beside the docs', () => {
  it('still serves the galaxy page at / and for unknown paths', async () => {
    const { app } = await withBoth()
    for (const path of ['/', '/anything']) {
      const res = await app.request(path)
      expect(res.status).toBe(200)
      expect(await res.text()).toBe(GALAXY_PAGE)
    }
  })

  it('still answers an unknown /api path with JSON 404', async () => {
    const { app } = await withBoth()
    const res = await app.request('/api/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not found' })
  })

  it('without a docs build, /docs paths get the galaxy page as before', async () => {
    const { app } = await setup(seededStore(), { webRoot, docsRoot: join(tmp, 'no-docs') })
    const res = await app.request('/docs/x')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(GALAXY_PAGE)
  })
})
