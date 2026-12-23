// Boot: the overlay, the 3D scene, the first load and the live event stream.
import { effect } from '@preact/signals'
import { h, render } from 'preact'
import { loadGalaxy, openEvents } from './api'
import { startRouter } from './router'
import { GalaxyScene } from './scene/scene'
import { back, flyby, view } from './state'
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
effect(() => {
  document.body.classList.toggle('flying', flyby.value)
})

addEventListener('keydown', (e) => {
  // Escape in a comment box cancels the comment, not the view.
  const target = e.target as HTMLElement | null
  if (target?.closest('textarea, input')) return
  // Escape stops a flyby first.
  if (e.key === 'Escape') {
    if (flyby.value) flyby.value = false
    else back()
  }
})

// The URL names the view: a reload or a shared link opens the same star, planet or document,
// scrolled where it was. It waits for the tasks, or every link would fall back to the galaxy.
// A failed load leaves the URL alone, so a reload once the server is back still opens it.
loadGalaxy()
  .then(startRouter)
  .catch((error) => console.error('galaxy: loading failed', error))
openEvents()
