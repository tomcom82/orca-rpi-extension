// One signal store shared by the Three.js scene and the Preact overlay. SSE handlers and clicks
// only call the actions below; the scene (through effect()) and the overlay both observe it.
import { batch, computed, signal } from '@preact/signals'
import type { Comment, CommentState, GalaxyEvent, PresenceView, Project, TaskView } from '@protocol'
import { designPath, findWorkflow, phaseById, progress } from '@workflows'
import { blocks, type Block } from './markdown'
import { toast } from './toasts'

export type View =
  | { mode: 'galaxy' }
  | { mode: 'system'; project: string }
  | { mode: 'planet'; project: string; taskId: string }
  | { mode: 'reader'; project: string; taskId: string; doc: string }

/** A star: a project with at least one open task. */
export type ProjectView = { name: string; tasks: TaskView[]; ready: number }

export type Connection = 'connecting' | 'live' | 'offline'

/** Open tasks by id. Closed tasks never stay here: the website shows open tasks only. */
export const tasks = signal<ReadonlyMap<string, TaskView>>(new Map())
export const view = signal<View>({ mode: 'galaxy' })
/** Flyby: the camera flies past every star in first person, ending in the last one's system.
 *  The header button toggles it; the scene flies, and sets it back to false when it lands. */
export const flyby = signal(false)
/** While flying: the stage (approaching the orb ship, aligned with its port, launching through it,
 *  flying; then at the last star arriving, panning round the orb, and its jump), the star being
 *  flown to, and how many there are. */
export const flybyStatus = signal<{
  stage: 'approach' | 'aligned' | 'launch' | 'flying' | 'arrive' | 'pan' | 'jump'
  name: string
  index: number
  total: number
} | null>(null)
/** Frames per second, rounded; the scene sets it every half second when it changes. Null until the first window ends. */
export const fps = signal<number | null>(null)
/** The F key shows and hides the fps readout. Not saved: a reload hides it. */
export const showFps = signal(false)
/** The R key shows and hides the status rings, worker moons and ready pulses, anywhere. A flyby
 *  turns them off as it starts and puts back what was there when it ends. Not saved. */
export const showRings = signal(true)
export const connection = signal<Connection>('connecting')
/** Everyone connected, as the server last sent it (you included); empty while the stream is down. */
export const online = signal<readonly PresenceView[]>([])
export const projects = computed(() => groupOpenTasksByProject(tasks.value))

/** Tasks closed while the page is open, by id, until the scene has spiralled their planet into
 *  the star (endClosing). They are no longer in `tasks`, so lists and counts drop them at once. */
export const closing = signal<ReadonlyMap<string, TaskView>>(new Map())
/** Projects whose last open task closed while the page is open: their star goes supernova. The
 *  scene takes them out with endDying once the explosion starts; a new task brings the star back. */
export const dying = signal<ReadonlySet<string>>(new Set())

/** The document open in the reader: its Markdown (null while loading), comments and any error. */
export const reader = signal<{ text: string | null; comments: Comment[]; error: string | null }>({
  text: null,
  comments: [],
  error: null,
})
/** The open document cut into commentable blocks. */
export const readerBlocks = computed<Block[]>(() => (reader.value.text === null ? [] : blocks(reader.value.text)))

/** Open tasks grouped by project, projects by name, tasks oldest first (as the server sends them). */
export function groupOpenTasksByProject(all: ReadonlyMap<string, TaskView>): ProjectView[] {
  const byName = new Map<string, TaskView[]>()
  for (const task of all.values()) {
    if (task.closedAt) continue
    const list = byName.get(task.project) ?? []
    list.push(task)
    byName.set(task.project, list)
  }
  return [...byName.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, list]) => {
      list.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      return { name, tasks: list, ready: list.filter((t) => t.ready).length }
    })
}

// ---------- actions ----------

/** `GET /api/galaxy` answered: replace every task. */
export function setGalaxy(list: readonly Project[]): void {
  const next = new Map<string, TaskView>()
  for (const project of list) for (const task of project.tasks) if (!task.closedAt) next.set(task.id, task)
  batch(() => {
    tasks.value = next
    keepViewValid()
  })
}

/** One SSE event from `/api/events`. */
export function applyEvent(event: GalaxyEvent): void {
  switch (event.type) {
    case 'task.updated': {
      if (event.task.closedAt) {
        closeTask(event.task.id)
        return
      }
      const next = new Map(tasks.value)
      // An event without the start request (an older server) keeps the one known.
      const start = event.task.start === undefined ? (tasks.value.get(event.task.id)?.start ?? null) : event.task.start
      next.set(event.task.id, { ...event.task, start })
      batch(() => {
        tasks.value = next
        // A new task brings a dying star back before it explodes.
        if (dying.value.has(event.task.project)) dying.value = without(dying.value, event.task.project)
        keepViewValid()
      })
      return
    }
    case 'task.closed':
      closeTask(event.taskId)
      return
    case 'comments.changed':
      // Only the open reader shows comments; api.ts reloads them (see followEvent and noteComments).
      return
    case 'start.changed': {
      const task = tasks.value.get(event.taskId)
      if (!task) return
      tasks.value = new Map(tasks.value).set(event.taskId, { ...task, start: event.start })
      if (event.start?.state === 'refused') toast('RPI Runner did not start ', { b: phaseTitle(event.start.phase) }, ` in ${task.worktree}: ${event.start.reason ?? 'no reason given'}`)
      return
    }
    case 'presence.changed':
      online.value = event.people
      return
  }
}

/** An open task's worktree went away: its planet spirals in, and its star dies with its last task. */
function closeTask(id: string): void {
  const task = tasks.value.get(id)
  if (!task) return
  const next = new Map(tasks.value)
  next.delete(id)
  const last = ![...next.values()].some((t) => t.project === task.project)
  batch(() => {
    tasks.value = next
    closing.value = new Map(closing.value).set(id, task)
    if (last) dying.value = new Set(dying.value).add(task.project)
    keepViewValid()
  })
  toast('Worktree ', { b: task.worktree }, ' removed · task ', { b: taskName(task) }, ' closed in S3 (kept in the archive)')
  if (last) toast('Last open task of ', { b: task.project }, ' closed · the star goes supernova')
}

/** The scene finished the spiral-in of a closed task's planet. */
export function endClosing(id: string): void {
  if (!closing.value.has(id)) return
  const next = new Map(closing.value)
  next.delete(id)
  closing.value = next
}

/** The scene started the supernova of a project's star; the remnant is the scene's alone. */
export function endDying(project: string): void {
  if (dying.value.has(project)) dying.value = without(dying.value, project)
}

function without<T>(set: ReadonlySet<T>, item: T): Set<T> {
  const next = new Set(set)
  next.delete(item)
  return next
}

/** The comment states last seen per `taskId/doc`, to tell what changed since. */
const seenComments = new Map<string, Map<string, CommentState>>()

/** Comments of a document as just loaded. Compared with the last load of the same document, the
 *  comments that moved on raise a toast: review sent, picked up by RPI Runner, resolved. The first
 *  load of a document only records them. */
export function noteComments(taskId: string, doc: string, comments: readonly Comment[]): void {
  const key = `${taskId}/${doc}`
  const before = seenComments.get(key)
  seenComments.set(key, new Map(comments.map((c) => [c.id, c.state])))
  if (!before) return
  const moved = (state: CommentState) => comments.filter((c) => c.state === state && before.has(c.id) && before.get(c.id) !== state).length
  const task = tasks.value.get(taskId)
  const sent = moved('sent')
  const delivered = moved('delivered')
  const resolved = moved('resolved')
  if (sent) toast('Review sent · ', plural(sent, 'comment'), ' on ', { b: doc }, ' written to S3 for RPI Runner')
  if (delivered) {
    toast(
      'RPI Runner picked up ',
      plural(delivered, 'comment'),
      ' · the agent in ',
      { b: task?.worktree ?? 'its worktree' },
      ' runs ',
      { code: '/rpi iterate' },
      ' · planet turns grey',
    )
  }
  if (resolved) toast('Revised ', { b: doc }, ' synced · ', plural(resolved, 'comment'), ' resolved')
}

/** Forgets what noteComments has seen; for tests. */
export function forgetComments(): void {
  seenComments.clear()
}

/** The task and document the reader shows, or null outside the reader. */
export function readerDoc(): { taskId: string; doc: string } | null {
  const v = view.value
  return v.mode === 'reader' ? { taskId: v.taskId, doc: v.doc } : null
}

/** Whether the reader shows this document (of this task, when `doc` is left out). */
export function readerShows(taskId: string, doc?: string): boolean {
  const open = readerDoc()
  return !!open && open.taskId === taskId && (doc === undefined || open.doc === doc)
}

/** Opens a document of the task in the reader; api.openDoc loads its text and comments. */
export function openReader(taskId: string, doc: string): void {
  const task = tasks.value.get(taskId)
  if (!task) return
  batch(() => {
    if (!readerShows(taskId, doc)) reader.value = { text: null, comments: [], error: null }
    view.value = { mode: 'reader', project: task.project, taskId, doc }
  })
}

/** The document's Markdown arrived; ignored when the reader moved on meanwhile. */
export function setReaderText(taskId: string, doc: string, text: string): void {
  if (readerShows(taskId, doc)) reader.value = { ...reader.value, text, error: null }
}

export function setReaderComments(taskId: string, doc: string, comments: Comment[]): void {
  noteComments(taskId, doc, comments)
  if (readerShows(taskId, doc)) reader.value = { ...reader.value, comments }
}

export function setReaderError(taskId: string, doc: string, error: string): void {
  if (readerShows(taskId, doc)) reader.value = { ...reader.value, error }
}

export function openGalaxy(): void {
  view.value = { mode: 'galaxy' }
}

export function openSystem(project: string): void {
  if (projects.value.some((p) => p.name === project)) view.value = { mode: 'system', project }
}

export function openPlanet(taskId: string): void {
  const task = tasks.value.get(taskId)
  if (task) view.value = { mode: 'planet', project: task.project, taskId }
}

/** One level up: reader → planet → system → galaxy. */
export function back(): void {
  const v = view.value
  if (v.mode === 'reader') openPlanet(v.taskId)
  else if (v.mode === 'planet') openSystem(v.project)
  else openGalaxy()
}

/** After tasks change: a view whose task or star is gone steps out to what still exists. */
function keepViewValid(): void {
  const v = view.value
  if (v.mode === 'galaxy') return
  const hasProject = projects.value.some((p) => p.name === v.project)
  if ((v.mode === 'planet' || v.mode === 'reader') && tasks.value.has(v.taskId)) return
  if (v.mode === 'system' && hasProject) return
  view.value = hasProject ? { mode: 'system', project: v.project } : { mode: 'galaxy' }
}

// ---------- derived, pure ----------

export const DAY_MS = 86_400_000

/** Orbits by the task's age, as in the mockup: this week, last week, older. */
export const RINGS = [
  { maxDays: 7, label: 'this week' },
  { maxDays: 14, label: 'last week' },
  { maxDays: Infinity, label: 'older' },
] as const

export function ageDays(task: Pick<TaskView, 'createdAt'>, now = Date.now()): number {
  const created = Date.parse(task.createdAt)
  return Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / DAY_MS)) : 0
}

export function ringOf(task: Pick<TaskView, 'createdAt'>, now = Date.now()): number {
  const age = ageDays(task, now)
  return RINGS.findIndex((ring) => age <= ring.maxDays)
}

/** The task's name: the description in its first request doc, else the last segment of its task directory. */
export function taskName(task: Pick<TaskView, 'taskDir' | 'worktree' | 'docs'>): string {
  const request = task.docs.filter((d) => /^\d+-request-.+\.md$/i.test(d)).sort()[0]
  if (request) return request.replace(/^\d+-request-|\.md$/gi, '').replaceAll('-', ' ')
  return task.taskDir.split('/').filter(Boolean).pop() ?? task.worktree
}

/** `busy`: an agent in the worktree works right now; `working`: in progress, no agent running. */
export type TaskStatus = 'ready' | 'done' | 'working' | 'busy'

/** An agent at work wins: the document may be changing under the reader. */
export function statusOf(task: Pick<TaskView, 'ready' | 'result' | 'working'>): TaskStatus {
  return task.working ? 'busy' : task.ready ? 'ready' : task.result ? 'done' : 'working'
}

/** The phase in words, as the planet label and side panel show it: "PRD ready", "outline", "PR". */
export function stateLabel(task: Pick<TaskView, 'ready' | 'result' | 'phase'>): string {
  const phase = task.phase ? (phaseById(task.phase)?.short ?? task.phase) : null
  if (task.ready) return `${phase ?? 'phase'} ready`
  if (task.result) return task.result.kind === 'pr' ? 'PR' : 'design doc'
  return phase ?? 'not started'
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** A star's line: "3 worktrees · 1 ready". */
export function countLabel(project: Pick<ProjectView, 'tasks' | 'ready'>): string {
  const n = plural(project.tasks.length, 'worktree')
  return project.ready ? `${n} · ${project.ready} ready` : n
}

export type SliceState = 'ready' | 'written' | 'missing'
/** `working`: the phase an agent in the worktree works on right now. */
export type PhaseSlice = { id: string; title: string; short: string; state: SliceState; docs: string[]; working: boolean }

/** The task's workflow as pie slices: a phase is written up to the furthest done one, or when its
 *  document exists; the furthest done phase is the ready one when the task is ready. */
export function phaseSlices(
  task: Pick<TaskView, 'workflow' | 'phase' | 'ready' | 'docs' | 'taskDir' | 'working' | 'workingOn'>,
): PhaseSlice[] {
  const workflow = findWorkflow(task.workflow)
  const status = taskProgress(task)
  const reached = task.phase ? workflow.phases.indexOf(task.phase) : -1
  const slices = status.phases.map((phase, i) => {
    const written = i <= reached || phase.docs.length > 0
    const state: SliceState = task.ready && phase.id === task.phase ? 'ready' : written ? 'written' : 'missing'
    const def = phaseById(phase.id)
    return { id: phase.id, title: phase.title, short: def?.short ?? phase.id, state, docs: phase.docs, working: false }
  })
  if (task.working) {
    // The phase RPI Runner says the agent is on; for a chat it did not start, the next one to write.
    const on = slices.find((s) => s.id === task.workingOn) ?? slices.find((s) => s.state === 'missing')
    if (on) on.working = true
  }
  return slices
}

/** Documents of the task that belong to no phase of its workflow, such as the request. */
export function otherDocs(task: Pick<TaskView, 'workflow' | 'docs' | 'taskDir'>): string[] {
  return taskProgress(task).others
}

/** The task's documents by phase. RPI Runner sends EGM's design doc (docs/designs/<task>.md) under
 *  its file name; in a workflow with a design phase it belongs to that phase, as in RPI Runner. */
function taskProgress(task: Pick<TaskView, 'workflow' | 'docs' | 'taskDir'>) {
  const workflow = findWorkflow(task.workflow)
  const design = designPath(task.taskDir).split('/').pop() ?? ''
  if (!task.docs.includes(design) || !workflow.phases.some((id) => phaseById(id)?.design)) return progress(workflow, task.docs, {})
  return progress(
    workflow,
    task.docs.filter((name) => name !== design),
    {},
    design,
  )
}

/** The document a link to the galaxy names: `#/tasks/<taskId>/docs/<name>`, as an EGM task's
 *  result link; null for any other hash. */
export function docFromHash(hash: string): { taskId: string; doc: string } | null {
  const route = routeFromHash(hash)
  return route.mode === 'reader' ? { taskId: route.taskId, doc: route.doc } : null
}

/** Where a URL points: the view without its project (the task names it), and for the reader the
 *  line the document was scrolled to. */
export type Route =
  | { mode: 'galaxy' }
  | { mode: 'system'; project: string }
  | { mode: 'planet'; taskId: string }
  | { mode: 'reader'; taskId: string; doc: string; line: number | null }

/** A phase's title, as RPI Runner names it: "TDD", "Structure outline"… */
export function phaseTitle(id: string): string {
  return phaseById(id)?.title ?? id
}

/** The phase Start would start for the task, as RPI Runner's Start button would: the one after its
 *  furthest done phase. None for a task not yet started (it needs a task description, given in
 *  Orca), one whose agent is at work, or one with every phase done. */
export function nextPhase(task: Pick<TaskView, 'workflow' | 'phase' | 'working'>): { id: string; title: string } | null {
  if (!task.phase || task.working) return null
  const phases = findWorkflow(task.workflow).phases
  const at = phases.indexOf(task.phase)
  const id = at < 0 ? undefined : phases[at + 1]
  return id ? { id, title: phaseTitle(id) } : null
}

/** The URL hash of a view: `#/`, `#/projects/<name>`, `#/tasks/<id>`, `#/tasks/<id>/docs/<name>`,
 *  the reader's with `?line=<n>` once scrolled. A reload or a shared link opens the same place. */
export function hashOf(v: View, line: number | null = null): string {
  const e = encodeURIComponent
  switch (v.mode) {
    case 'galaxy':
      return '#/'
    case 'system':
      return `#/projects/${e(v.project)}`
    case 'planet':
      return `#/tasks/${e(v.taskId)}`
    case 'reader':
      return `#/tasks/${e(v.taskId)}/docs/${e(v.doc)}${line && line > 1 ? `?line=${line}` : ''}`
  }
}

/** The route a hash names; anything unknown or malformed is the galaxy. */
export function routeFromHash(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?')
  const parts = path.split('/').filter(Boolean)
  let decoded: string[]
  try {
    decoded = parts.map((p) => decodeURIComponent(p))
  } catch {
    return { mode: 'galaxy' }
  }
  const [a, b, c, d] = decoded
  if (parts.length === 2 && a === 'projects') return { mode: 'system', project: b! }
  if (parts.length === 2 && a === 'tasks') return { mode: 'planet', taskId: b! }
  if (parts.length === 4 && a === 'tasks' && c === 'docs') {
    const n = Number(new URLSearchParams(query).get('line'))
    return { mode: 'reader', taskId: b!, doc: d!, line: Number.isInteger(n) && n > 0 ? n : null }
  }
  return { mode: 'galaxy' }
}

/** A reader line to scroll to once the document is drawn, from a reloaded URL. */
export const pendingLine = signal<number | null>(null)
