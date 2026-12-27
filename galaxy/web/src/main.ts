// Boot: the overlay, the 3D scene, the session check, then the first load and the live event stream.
import { effect, untracked } from '@preact/signals'
import { h, render } from 'preact'
import { loadGalaxy, openEvents, whoAmI } from './api'
import { startRouter } from './router'
import { GalaxyScene } from './scene/scene'
import { me } from './session'
import { back, flyby, showRings, setGalaxy, showFps, view } from './state'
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

// The planet view blurs the galaxy behind the pie, as in the mockup; the reader keeps it blurred,
// and so does the login card.
effect(() => {
  const mode = view.value.mode
  document.body.classList.toggle('flat', mode === 'planet' || mode === 'reader' || me.value === null)
  document.body.classList.toggle('reading', mode === 'reader')
})
// A flyby starts clean, without the status rings, and puts back what was there when it ends.
let ringsBeforeFlyby: boolean | null = null
effect(() => {
  const flying = flyby.value
  document.body.classList.toggle('flying', flying)
  untracked(() => {
    if (flying && ringsBeforeFlyby === null) {
      ringsBeforeFlyby = showRings.value
      showRings.value = false
    } else if (!flying && ringsBeforeFlyby !== null) {
      showRings.value = ringsBeforeFlyby
      ringsBeforeFlyby = null
    }
  })
})

addEventListener('keydown', (e) => {
  // Escape in a comment box cancels the comment, not the view.
  const target = e.target as HTMLElement | null
  if (target?.closest('textarea, input')) return
  // F shows or hides the fps readout; Cmd+F and the like stay the browser's.
  if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    showFps.value = !showFps.value
    return
  }
  // R shows or hides the status rings, worker moons and ready pulses.
  if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    showRings.value = !showRings.value
    return
  }
  // Escape stops a flyby first.
  if (e.key === 'Escape') {
    if (flyby.value) flyby.value = false
    else back()
  }
})

// Nothing loads until someone is signed in; signing out drops the tasks and the event stream, so
// nothing stays behind the login card.
// The URL names the view: a reload or a shared link opens the same star, planet or document,
// scrolled where it was. It waits for the tasks, or every link would fall back to the galaxy.
// A failed load leaves the URL alone, so a reload once the server is back still opens it.
let routerStarted = false
let closeEvents: (() => void) | null = null
effect(() => {
  const who = me.value
  // Only `me` drives this: what runs below reads other signals.
  untracked(() => {
    if (typeof who === 'string') {
      if (closeEvents) return
      loadGalaxy()
        .then(() => {
          if (routerStarted) return
          routerStarted = true
          startRouter()
        })
        .catch((error) => console.error('galaxy: loading failed', error))
      closeEvents = openEvents()
    } else if (who === null) {
      closeEvents?.()
      closeEvents = null
      setGalaxy([])
    }
  })
})
void whoAmI()
