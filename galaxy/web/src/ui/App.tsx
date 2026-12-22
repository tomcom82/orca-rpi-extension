// The HTML overlay on the canvas: header with crumbs and legend, the side panel, in the planet
// view the phase pie, the reader and the toasts. It renders from the same signals the scene follows.
import { COLORS } from '../palette'
import { connection, openGalaxy, openPlanet, openSystem, taskName, tasks, view } from '../state'
import { PhasePie } from './PhasePie'
import { Reader } from './Reader'
import { SidePanel } from './SidePanel'
import { Toasts } from './Toasts'

export function App() {
  const v = view.value
  const task = v.mode === 'planet' ? tasks.value.get(v.taskId) : undefined
  return (
    <>
      <header>
        <h1>RPI GALAXY</h1>
        <Crumbs />
        <Legend />
      </header>
      <div id="flat" class={task ? 'shown' : undefined}>
        {task && <PhasePie task={task} />}
      </div>
      {v.mode === 'reader' && <Reader key={`${v.taskId}/${v.doc}`} taskId={v.taskId} doc={v.doc} />}
      <SidePanel />
      <Toasts />
    </>
  )
}

const CONNECTION_TEXT = { connecting: 'connecting…', live: 'live', offline: 'offline, retrying' } as const

function Crumbs() {
  const v = view.value
  const task = v.mode === 'planet' || v.mode === 'reader' ? tasks.value.get(v.taskId) : undefined
  return (
    <nav class="crumbs" aria-label="Breadcrumbs">
      <span class={`conn ${connection.value}`} title="Live updates from the galaxy server">
        {CONNECTION_TEXT[connection.value]}
      </span>
      {' · '}
      <a href="#" onClick={(e) => (e.preventDefault(), openGalaxy())}>
        galaxy
      </a>
      {v.mode !== 'galaxy' && (
        <>
          {' › '}
          <a href="#" onClick={(e) => (e.preventDefault(), openSystem(v.project))}>
            {v.project}
          </a>
        </>
      )}
      {task && v.mode === 'planet' && (
        <>
          {' › '}
          {task.worktree} · {taskName(task)}
        </>
      )}
      {task && v.mode === 'reader' && (
        <>
          {' › '}
          <a href="#" onClick={(e) => (e.preventDefault(), openPlanet(task.id))}>
            {task.worktree} · {taskName(task)}
          </a>
          {' › '}
          {v.doc}
        </>
      )}
    </nav>
  )
}

function Legend() {
  return (
    <div class="legend">
      <span>
        <span class="dot" style={{ background: COLORS.ready }} />
        ready for review
      </span>
      <span>
        <span class="dot" style={{ background: COLORS.busy }} />
        agent working
      </span>
      <span>
        <span class="dot" style={{ background: COLORS.work }} />
        in progress
      </span>
      <span>
        <span class="dot" style={{ background: COLORS.done }} />
        done (PR / doc)
      </span>
    </div>
  )
}
