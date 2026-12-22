// The side panel, per view: projects in the galaxy, worktrees in a system, documents of a planet,
// and while reading, the document's comments with Send review.
import type { TaskView } from '@protocol'
import { DOC_NAME_PATTERN } from '@protocol'
import { openDoc } from '../api'
import { starLook } from '../palette'
import {
  ageDays,
  countLabel,
  openGalaxy,
  openPlanet,
  openSystem,
  otherDocs,
  phaseSlices,
  plural,
  projects,
  stateLabel,
  statusOf,
  taskName,
  tasks,
  view,
  type ProjectView,
} from '../state'
import { CommentList } from './CommentList'
import { RESULT_TEXT, safeResult, sliceDoc } from './PhasePie'

export function SidePanel() {
  const v = view.value
  return (
    <aside class="side">
      {v.mode === 'galaxy' && <GalaxyList list={projects.value} />}
      {v.mode === 'system' && <SystemList project={projects.value.find((p) => p.name === v.project)} />}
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
      {list.length === 0 && (
        <p class="hint empty">
          No synced tasks yet. Switch on <b>Sync to galaxy server</b> in RPI Runner and connect it in its Galaxy tab.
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
      <div class="sub">Planets are worktrees. Orbits: this week, last week, older.</div>
      {project.tasks.map((task) => {
        const status = statusOf(task)
        return (
          <button type="button" key={task.id} class={status === 'ready' ? 'row isready' : 'row'} data-task={task.id} onClick={() => openPlanet(task.id)}>
            <span>
              {taskName(task)}
              <br />
              <span class="hint">
                {task.worktree} · {stateLabel(task)} · {ageDays(task, now)} d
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
        worktree {task.worktree} · {task.owner} · {stateLabel(task)} · {plural(age, 'day')} old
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
      <p class="hint">
        Opens the rendered document. Comment on paragraphs; RPI Runner hands the review to the agent in worktree <b>{task.worktree}</b>.
      </p>
    </>
  )
}
