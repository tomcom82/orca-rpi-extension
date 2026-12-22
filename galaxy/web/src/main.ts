// Boot: the overlay, the 3D scene, the first load and the live event stream.
import { effect } from '@preact/signals'
import { h, render } from 'preact'
import { loadGalaxy, openDoc, openEvents } from './api'
import { GalaxyScene } from './scene/scene'
import { back, docFromHash, tasks, view } from './state'
import { App } from './ui/App'
import './style.css'

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

render(h(App, {}), byId('app'))

try {
  new GalaxyScene(byId<HTMLCanvasElement>('galaxy'), byId('labels')).start()
} catch (error) {
  // No WebGL: the side panel and phase pie still work.
  console.error('galaxy: the 3D scene could not start', error)
  document.body.classList.add('no-webgl')
}

// The planet view blurs the galaxy behind the pie, as in the mockup; the reader keeps it blurred.
effect(() => {
  const mode = view.value.mode
  document.body.classList.toggle('flat', mode === 'planet' || mode === 'reader')
  document.body.classList.toggle('reading', mode === 'reader')
})

addEventListener('keydown', (e) => {
  // Escape in a comment box cancels the comment, not the view.
  const target = e.target as HTMLElement | null
  if (target?.closest('textarea, input')) return
  if (e.key === 'Escape') back()
})

/** A link to a document (`#/tasks/<id>/docs/<name>`, an EGM task's result) opens it in the reader. */
function followHash(): void {
  const link = docFromHash(location.hash)
  if (link && tasks.value.has(link.taskId)) void openDoc(link.taskId, link.doc)
}

loadGalaxy()
  .then(followHash)
  .catch((error) => console.error('galaxy: loading failed', error))
addEventListener('hashchange', followHash)
openEvents()
