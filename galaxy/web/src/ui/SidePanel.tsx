// The side panel, per view: projects in the galaxy, worktrees in a system, documents of a planet,
// and while reading, the document's comments with Send review.
import type { TaskView } from '@protocol'
import { DOC_NAME_PATTERN } from '@protocol'
import { useState } from 'preact/hooks'
import { openDoc, startPhase } from '../api'
import { starLook } from '../palette'
import {
  ageDays,
  countLabel,
  openGalaxy,
  openPlanet,
  openSystem,
  otherDocs,
  nextPhase,
  phaseSlices,
  phaseTitle,
  plural,
  stateLabel,
  statusOf,
  taskName,
  tasks,
  view,
  type ProjectView,
} from '../state'
import { person, visibleProjects } from '../people'
import { me } from '../session'
import { CommentList } from './CommentList'
import { RESULT_TEXT, safeResult, sliceDoc } from './PhasePie'

export function SidePanel() {
  const v = view.value
  return (
    <aside class="side">
      {v.mode === 'galaxy' && <GalaxyList list={visibleProjects.value} />}
      {v.mode === 'system' && <SystemList project={visibleProjects.value.find((p) => p.name === v.project)} />}
      {v.mode === 'planet' && <PlanetDocs task={tasks.value.get(v.taskId)} />}
      {v.mode === 'reader' && <ReaderSide taskId={v.taskId} doc={v.doc} />}
    </aside>
  )
}

function GalaxyList({ list }: { list: ProjectView[] }) {
  return (
    <>
      <h2>Galaxy</h2>
      <div class="sub">Each star is a project with active worktrees. Click a star to fly into its system.</div>
      {list.length === 0 && person.value === null && (
        <p class="hint empty">
          No synced tasks yet. Switch on <b>Sync to galaxy server</b> in RPI Runner and connect it in its Galaxy tab.
        </p>
      )}
      {list.length === 0 && person.value !== null && (
        <p class="hint empty">
          <b>{person.value}</b> has no open tasks. Choose Everyone at the top to see all planets.
        </p>
      )}
      {list.map((p) => (
        <button type="button" key={p.name} class={p.ready ? 'row isready' : 'row'} data-project={p.name} onClick={() => openSystem(p.name)}>
          <span>
            <span class="dot" style={{ background: `rgb(${starLook(p.name).glow})` }} />
            {p.name}
          </span>
          <span class="state">{countLabel(p)}</span>
        </button>
      ))}
    </>
  )
}

const STATUS_TEXT = { ready: 'ready for review', working: 'in progress', busy: 'agent working' } as const

function SystemList({ project }: { project: ProjectView | undefined }) {
  if (!project) return null
  const now = Date.now()
  return (
    <>
      <button type="button" class="back" onClick={openGalaxy}>
        ← Galaxy
      </button>
      <h2>{project.name}</h2>
      <div class="sub">Planets are tasks. Orbits: this week, last week, older.</div>
      {project.tasks.map((task) => {
        const status = statusOf(task)
        return (
          <button type="button" key={task.id} class={status === 'ready' ? 'row isready' : 'row'} data-task={task.id} onClick={() => openPlanet(task.id)}>
            <span>
              {taskName(task)}
              <br />
              <span class="hint">
                <span class="who">{task.owner}</span> · {task.worktree} · {stateLabel(task)} · {ageDays(task, now)} d
              </span>
            </span>
            <span class={`state ${status}`}>{status === 'done' ? stateLabel(task) : STATUS_TEXT[status]}</span>
          </button>
        )
      })}
    </>
  )
}

function DocRow({ task, name, ready }: { task: TaskView; name: string; ready: boolean }) {
  const cls = ready ? 'row isready' : 'row'
  if (!DOC_NAME_PATTERN.test(name)) {
    return (
      <div class={`${cls} missing`}>
        <span>{name}</span>
        <span class="state">not synced</span>
      </div>
    )
  }
  return (
    <button type="button" class={cls} data-doc={name} onClick={() => void openDoc(task.id, name)}>
      <span>{name}</span>
      <span class="state">{ready ? 'ready for review' : 'open'}</span>
    </button>
  )
}

function ReaderSide({ taskId, doc }: { taskId: string; doc: string }) {
  const task = tasks.value.get(taskId)
  return task ? <CommentList task={task} doc={doc} /> : null
}

function PlanetDocs({ task }: { task: TaskView | undefined }) {
  if (!task) return null
  const slices = phaseSlices(task)
  const others = otherDocs(task)
  const ready = slices.find((s) => s.state === 'ready')
  const readyDoc = ready ? sliceDoc(ready) : null
  const result = safeResult(task)
  const age = ageDays(task)
  return (
    <>
      <button type="button" class="back" onClick={() => openSystem(task.project)}>
        ← {task.project}
      </button>
      <h2>{taskName(task)}</h2>
      <div class="sub">
        <span class="who">{task.owner}</span> · worktree {task.worktree} · {stateLabel(task)} · {plural(age, 'day')} old
      </div>
      {slices.map((slice) =>
        slice.docs.length ? (
          slice.docs.map((name) => <DocRow key={name} task={task} name={name} ready={slice.state === 'ready' && name === readyDoc} />)
        ) : (
          <div key={slice.id} class={slice.state === 'missing' ? 'row missing' : 'row'}>
            <span>{slice.title}</span>
            <span class="state">{slice.state === 'missing' ? 'not yet' : 'done'}</span>
          </div>
        ),
      )}
      {others.length > 0 && <div class="sub others">Other documents</div>}
      {others.map((name) => (
        <DocRow key={name} task={task} name={name} ready={false} />
      ))}
      {result && (
        <div class="result">
          Result:{' '}
          <a href={result.url} target="_blank" rel="noopener" data-result={result.kind}>
            {RESULT_TEXT[result.kind]} ↗
          </a>
        </div>
      )}
      {readyDoc && (
        <button type="button" class="primary" onClick={() => void openDoc(task.id, readyDoc)}>
          Review {readyDoc}
        </button>
      )}
      <StartNext task={task} />
      <p class="hint">
        Opens the rendered document. Comment on paragraphs; RPI Runner hands the review to the agent in worktree <b>{task.worktree}</b>.
      </p>
    </>
  )
}

/** Start <next phase>: RPI Runner in that worktree starts it as its own Start button would. Only the
 *  task's owner gets the button; everyone sees the request waiting, and why RPI Runner refused one. */
function StartNext({ task }: { task: TaskView }) {
  const [error, setError] = useState<string | null>(null)
  const [pressed, setPressed] = useState(false)
  const next = nextPhase(task)
  const start = task.start ?? null
  const waiting = start?.state === 'waiting'
  if (waiting) {
    return (
      <p class="hint starting" data-start="waiting">
        Waiting for RPI Runner to start <b>{phaseTitle(start.phase)}</b> in {task.worktree}… It picks this up within about 10 s
        while Orca runs.
      </p>
    )
  }
  if (!next) return null
  async function press(phase: string) {
    setPressed(true)
    setError(null)
    try {
      await startPhase(task.id, phase)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPressed(false)
    }
  }
  return (
    <>
      {task.owner === me.value ? (
        <button type="button" class="primary start" data-start-phase={next.id} disabled={pressed} onClick={() => void press(next.id)}>
          ▶ Start {next.title}
        </button>
      ) : (
        <p class="hint" data-start="owner-only">
          Only <span class="who">{task.owner}</span> can start <b>{next.title}</b>.
        </p>
      )}
      {start?.state === 'refused' && start.phase === next.id && (
        <p class="hint error" data-start="refused">
          RPI Runner did not start {phaseTitle(start.phase)}: {start.reason}
        </p>
      )}
      {error && <p class="hint error">{error}</p>}
    </>
  )
}
