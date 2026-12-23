import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteReaderLine, startRouter } from '../src/router'
import { back, hashOf, openPlanet, openSystem, pendingLine, routeFromHash, setGalaxy, view } from '../src/state'
import { reset, task } from './fixtures'

const DOC = '04-prd-x.md'

describe('hashOf and routeFromHash', () => {
  it('give each view its URL and read it back', () => {
    expect(hashOf({ mode: 'galaxy' })).toBe('#/')
    expect(hashOf({ mode: 'system', project: 'orca rpi' })).toBe('#/projects/orca%20rpi')
    expect(hashOf({ mode: 'planet', project: 'p', taskId: 't1' })).toBe('#/tasks/t1')
    expect(hashOf({ mode: 'reader', project: 'p', taskId: 't1', doc: DOC })).toBe(`#/tasks/t1/docs/${DOC}`)
    expect(hashOf({ mode: 'reader', project: 'p', taskId: 't1', doc: DOC }, 42)).toBe(`#/tasks/t1/docs/${DOC}?line=42`)

    expect(routeFromHash('#/')).toEqual({ mode: 'galaxy' })
    expect(routeFromHash('')).toEqual({ mode: 'galaxy' })
    expect(routeFromHash('#/projects/orca%20rpi')).toEqual({ mode: 'system', project: 'orca rpi' })
    expect(routeFromHash('#/tasks/t1')).toEqual({ mode: 'planet', taskId: 't1' })
    expect(routeFromHash(`#/tasks/t1/docs/${DOC}`)).toEqual({ mode: 'reader', taskId: 't1', doc: DOC, line: null })
    expect(routeFromHash(`#/tasks/t1/docs/${DOC}?line=42`)).toEqual({ mode: 'reader', taskId: 't1', doc: DOC, line: 42 })
  })

  it('reads anything odd as the galaxy, and a bad line as none', () => {
    expect(routeFromHash('#/nope/1')).toEqual({ mode: 'galaxy' })
    expect(routeFromHash('#/projects/%E0%A4%A')).toEqual({ mode: 'galaxy' })
    expect(routeFromHash(`#/tasks/t1/docs/${DOC}?line=-3`)).toMatchObject({ line: null })
    expect(routeFromHash(`#/tasks/t1/docs/${DOC}?line=x`)).toMatchObject({ line: null })
  })
})

describe('router', () => {
  let stop: (() => void) | null = null

  beforeEach(() => {
    reset()
    pendingLine.value = null
    history.replaceState(null, '', '#/')
    // openDoc loads the text and comments.
    vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('/docs/') ? '# PRD\n' : '[]', { status: 200 }))
    setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('t1', { docs: [DOC] })] }])
  })

  afterEach(() => {
    stop?.()
    stop = null
    vi.unstubAllGlobals()
  })

  /** A reload on `hash`: the page starts with it, then the router applies it. */
  function reloadOn(hash: string) {
    history.replaceState(null, '', hash)
    stop = startRouter()
  }

  it('a reload opens the system, planet or document the URL names', () => {
    reloadOn('#/projects/orca-rpi-extension')
    expect(view.value).toEqual({ mode: 'system', project: 'orca-rpi-extension' })
    stop!()

    reloadOn('#/tasks/t1')
    expect(view.value).toEqual({ mode: 'planet', project: 'orca-rpi-extension', taskId: 't1' })
    stop!()

    reloadOn(`#/tasks/t1/docs/${DOC}?line=7`)
    expect(view.value).toEqual({ mode: 'reader', project: 'orca-rpi-extension', taskId: 't1', doc: DOC })
    // The reader scrolls there once the blocks are drawn.
    expect(pendingLine.value).toBe(7)
    // The URL is left as it was, line and all.
    expect(location.hash).toBe(`#/tasks/t1/docs/${DOC}?line=7`)
  })

  it('a URL to a task or star that is gone opens the galaxy', () => {
    reloadOn('#/tasks/closed-one')
    expect(view.value).toEqual({ mode: 'galaxy' })
    expect(location.hash).toBe('#/')
    stop!()
    reloadOn('#/projects/gone')
    expect(view.value).toEqual({ mode: 'galaxy' })
  })

  it('each view change becomes a history entry with its URL', () => {
    reloadOn('#/')
    const before = history.length
    openSystem('orca-rpi-extension')
    expect(location.hash).toBe('#/projects/orca-rpi-extension')
    openPlanet('t1')
    expect(location.hash).toBe('#/tasks/t1')
    back()
    expect(location.hash).toBe('#/projects/orca-rpi-extension')
    expect(history.length).toBe(before + 3)
  })

  it('scrolling the reader rewrites the line without a new history entry; a new document starts at the top', () => {
    reloadOn(`#/tasks/t1/docs/${DOC}`)
    const before = history.length
    noteReaderLine(12)
    expect(location.hash).toBe(`#/tasks/t1/docs/${DOC}?line=12`)
    noteReaderLine(30)
    expect(location.hash).toBe(`#/tasks/t1/docs/${DOC}?line=30`)
    noteReaderLine(null)
    expect(location.hash).toBe(`#/tasks/t1/docs/${DOC}`)
    expect(history.length).toBe(before)

    noteReaderLine(30)
    back()
    expect(location.hash).toBe('#/tasks/t1')
    // Outside the reader a line means nothing.
    noteReaderLine(5)
    expect(location.hash).toBe('#/tasks/t1')
  })

  it('a document\'s own #section link does not leave the reader, and the URL stays the reader\'s', () => {
    reloadOn(`#/tasks/t1/docs/${DOC}`)
    noteReaderLine(9)
    history.replaceState(null, '', '#design')
    dispatchEvent(new HashChangeEvent('hashchange'))
    expect(view.value).toMatchObject({ mode: 'reader', taskId: 't1', doc: DOC })
    expect(location.hash).toBe(`#/tasks/t1/docs/${DOC}?line=9`)
  })

  it('Back in the browser goes to the view in the URL', () => {
    reloadOn('#/')
    openPlanet('t1')
    history.replaceState(null, '', '#/projects/orca-rpi-extension')
    dispatchEvent(new PopStateEvent('popstate'))
    expect(view.value).toEqual({ mode: 'system', project: 'orca-rpi-extension' })
  })
})
