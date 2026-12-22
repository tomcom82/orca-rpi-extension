// Keeps the URL in step with the view, so a reload, a shared link or the browser's Back and Forward
// buttons land in the same place: `#/`, `#/projects/<name>`, `#/tasks/<id>`,
// `#/tasks/<id>/docs/<name>?line=<n>`. Every view change is a history entry; scrolling the reader
// only rewrites the current one.
import { effect } from '@preact/signals'
import { openDoc } from './api'
import { hashOf, openGalaxy, openPlanet, openSystem, pendingLine, projects, routeFromHash, tasks, view, type View } from './state'

/** The reader's top line as last reported while scrolling; null at the top or outside the reader. */
let readerLine: number | null = null
/** Set once the first route is applied: before that, writing the URL would wipe the one loaded. */
let started = false

const sameDoc = (a: View, b: View) =>
  a.mode === 'reader' && b.mode === 'reader' && a.taskId === b.taskId && a.doc === b.doc

/** Opens what the URL names; what no longer exists (a closed task, a star gone) opens the galaxy. */
export function followUrl(): void {
  // Not a route (a document's own `#section` link): stay, and put the view's URL back.
  if (location.hash && !location.hash.startsWith('#/')) {
    history.replaceState(null, '', hashOf(view.value, view.value.mode === 'reader' ? readerLine : null))
    return
  }
  const route = routeFromHash(location.hash)
  switch (route.mode) {
    case 'galaxy':
      openGalaxy()
      return
    case 'system':
      if (projects.value.some((p) => p.name === route.project)) openSystem(route.project)
      else openGalaxy()
      return
    case 'planet':
      if (tasks.value.has(route.taskId)) openPlanet(route.taskId)
      else openGalaxy()
      return
    case 'reader': {
      if (!tasks.value.has(route.taskId)) return openGalaxy()
      const v = view.value
      const already = v.mode === 'reader' && v.taskId === route.taskId && v.doc === route.doc
      readerLine = route.line
      pendingLine.value = route.line
      if (!already) void openDoc(route.taskId, route.doc)
      return
    }
  }
}

/** The reader scrolled: `line` is the block at its top. Rewrites the URL without a history entry. */
export function noteReaderLine(line: number | null): void {
  const v = view.value
  if (v.mode !== 'reader' || line === readerLine) return
  readerLine = line
  history.replaceState(null, '', hashOf(v, line))
}

/** Applies the URL once the galaxy is loaded, then mirrors every view change into it. Answers a
 *  stop function (for tests). */
export function startRouter(): () => void {
  followUrl()
  started = true
  let last: View = view.value
  const dispose = effect(() => {
    const v = view.value
    if (!started) return
    // A new document starts at its top; the same one (a reload of its text) keeps its line.
    if (!sameDoc(v, last)) readerLine = null
    last = v
    const hash = hashOf(v, v.mode === 'reader' ? readerLine : null)
    if (hash !== location.hash) history.pushState(null, '', hash)
  })
  // Back and Forward, and a hash typed or clicked (a design-doc result link).
  addEventListener('popstate', followUrl)
  addEventListener('hashchange', followUrl)
  return () => {
    dispose()
    started = false
    readerLine = null
    removeEventListener('popstate', followUrl)
    removeEventListener('hashchange', followUrl)
  }
}
