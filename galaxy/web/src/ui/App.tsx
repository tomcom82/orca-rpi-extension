// The HTML overlay on the canvas: header with crumbs, legend and who is signed in, the side panel,
// in the planet view the phase pie, the reader and the toasts. Signed out, only the login card.
// It renders from the same signals the scene follows.
import type { PresenceView } from '@protocol'
import { logout } from '../api'
import { COLORS } from '../palette'
import { people, person, setPerson, visibleProjects } from '../people'
import { useEffect, useRef, useState } from 'preact/hooks'
import { me } from '../session'
import { requestSkyEvent, SKY_EVENTS, type SkyEventId, type SkyView } from '../skyEvents'
import { connection, flyby, flybyStatus, online, openGalaxy, openPlanet, openSystem, taskName, tasks, view } from '../state'
import { FrameRate } from './FrameRate'
import { Login } from './Login'
import { outsideChart, PhasePie } from './PhasePie'
import { Reader } from './Reader'
import { SidePanel } from './SidePanel'
import { Toasts } from './Toasts'

export function App() {
  const who = me.value
  // Still asking the server who is signed in: draw nothing yet.
  if (who === undefined) return null
  if (who === null) return <Login />
  const v = view.value
  const task = v.mode === 'planet' ? tasks.value.get(v.taskId) : undefined
  return (
    <>
      <header>
        <h1>RPI GALAXY</h1>
        <Crumbs />
        <Legend />
        <PersonFilter />
        <FlybyButton />
        <a class="pill" href="/docs/" target="_blank" rel="noopener">
          Docs
        </a>
        <Online />
        <span class="who me">{who}</span>
        <button type="button" class="pill" onClick={() => void logout()}>
          Sign out
        </button>
      </header>
      <FlybyHud />
      {/* A click beside the pie closes it, back to the star system. */}
      <div
        id="flat"
        class={task ? 'shown' : undefined}
        onClick={(e) => {
          if (task && outsideChart(e.target as Element, e.clientX, e.clientY)) openSystem(task.project)
        }}
      >
        {task && <PhasePie task={task} />}
      </div>
      {v.mode === 'reader' && <Reader key={`${v.taskId}/${v.doc}`} taskId={v.taskId} doc={v.doc} />}
      <SidePanel />
      <FrameRate />
      <Toasts />
    </>
  )
}

/** Top right: show everyone's planets, or one person's. A chosen person without open tasks now
 *  stays listed, so the choice is still visible and can be undone. */
function PersonFilter() {
  const who = person.value
  const list = people.value
  const names = who && !list.some((p) => p.name === who) ? [...list, { name: who, tasks: 0 }] : list
  return (
    <select
      class={who ? 'people on' : 'people'}
      aria-label="Show the planets of"
      title="Show everyone's planets, or one person's"
      value={who ?? ''}
      onChange={(e) => setPerson((e.currentTarget as HTMLSelectElement).value || null)}
    >
      <option value="">Everyone</option>
      {names.map((p) => (
        <option key={p.name} value={p.name}>
          {p.name} ({p.tasks})
        </option>
      ))}
    </select>
  )
}

/** Top right: fly past every star in first person, or stop and glide back. Its ▾ opens a menu of
 *  sky events to play now (skyEvents.ts); a system event needs a star to fly to. */
function FlybyButton() {
  const on = flyby.value
  const none = visibleProjects.value.length === 0
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    addEventListener('pointerdown', onDown)
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('pointerdown', onDown)
      removeEventListener('keydown', onKey)
    }
  }, [open])
  const play = (id: SkyEventId) => {
    setOpen(false)
    requestSkyEvent(id)
  }
  const group = (view: SkyView, title: string) => (
    <>
      <li class="menuhead" role="presentation">
        {title}
      </li>
      {SKY_EVENTS.filter((e) => e.view === view).map((e) => (
        <li key={e.id} role="none">
          <button
            type="button"
            role="menuitem"
            disabled={view === 'system' && none}
            title={view === 'system' && none ? 'No star systems yet' : undefined}
            onClick={() => play(e.id)}
          >
            {e.name}
          </button>
        </li>
      ))}
    </>
  )
  return (
    <div class={on ? 'flysplit on' : 'flysplit'} ref={root}>
      <button
        type="button"
        class={on ? 'flybtn on' : 'flybtn'}
        aria-pressed={on}
        disabled={!on && none}
        title={on ? 'Stop the flyby (Esc)' : none ? 'No stars to fly past yet' : 'Fly past every star, ending at the last one'}
        onClick={() => (flyby.value = !on)}
      >
        {on ? '■ Stop flyby' : '✈ Flyby'}
      </button>
      {!on && (
        <button
          type="button"
          class="flybtn caret"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Play a sky event"
          title="Play a sky event"
          onClick={() => setOpen(!open)}
        >
          ▾
        </button>
      )}
      {open && !on && (
        <ul class="flymenu" role="menu" aria-label="Sky events">
          {group('galaxy', 'Galaxy')}
          {group('system', 'Star system')}
        </ul>
      )}
    </div>
  )
}

/** How someone is connected, in words: "website open, RPI Runner syncing". */
function howConnected(p: PresenceView): string {
  return [p.website && 'website open', p.runner && 'RPI Runner syncing'].filter(Boolean).join(', ')
}

/** Chips shown before the rest fold into "+N". */
const MAX_CHIPS = 3

/** Top right, before your name: everyone else connected right now. ◉ marks the website open,
 *  ⟳ RPI Runner syncing; a click shows that person's planets, like the person filter. On a narrow
 *  screen only the count shows. */
function Online() {
  const others = online.value.filter((p) => p.name !== me.value)
  if (others.length === 0) return null
  const shown = others.slice(0, MAX_CHIPS)
  const rest = others.slice(MAX_CHIPS)
  return (
    <>
      <span class="online" aria-label="Also connected">
        {shown.map((p) => (
          <button key={p.name} type="button" class="chip who" title={`${p.name}: ${howConnected(p)}`} onClick={() => setPerson(p.name)}>
            {p.name}
            <span class="m">
              {p.website && '◉'}
              {p.runner && '⟳'}
            </span>
          </button>
        ))}
        {rest.length > 0 && (
          <span class="more" title={rest.map((p) => p.name).join(', ')}>
            +{rest.length}
          </span>
        )}
      </span>
      <span class="online-count" title={others.map((p) => p.name).join(', ')}>
        <span class="livedot" />
        {others.length}
      </span>
    </>
  )
}

/** While flying: the fade in from black on take-off; nothing else covers the view. */
function FlybyHud() {
  const status = flybyStatus.value
  if (!status) return null
  return (
    <>
      {/* Keyed so it plays once, on take-off. */}
      <div id="flyfade" key="fade" />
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
