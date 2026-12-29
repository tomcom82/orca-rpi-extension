// The plugin's worker. It finds the focused workspace's task directory, works out the next phase
// from the documents in it, and starts that phase in a new agent chat. The plugin host API can
// only launch agents in terminals, so chats go through the `orca agent launch` CLI.
import type { OrcaWorkerApi } from 'orca/worker'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startGalaxySync, type GalaxySync } from './galaxy'
import type { RunnerConfig, RunnerState } from './protocol'
import {
  agentKind,
  cli,
  clock,
  configKey,
  documents,
  exists,
  launchAgent,
  relativePosix,
  ROOTS,
  system,
  taskDirs,
  taskRoot,
  taskRoots,
  withOutlineDone,
  type TaskDir,
  type Workspace
} from './tasks'
import { describeFlow, designPath, findWorkflow, PHASES, phaseById, progress, QUIET_MS, SIGIL, taskSlug, workflowsFor } from './workflows'

// Tests reach these through the worker module.
export { cli, clock, system, taskRoot }

const STATUS_ITEM = 'next-phase'

/** Kept in storage per workspace path. */
type WorkspaceConfig = {
  workflowId?: string
  /** Per phase: false stops it from advancing on its own; missing means on. */
  autoAdvance: Record<string, boolean>
  /** Implement runs every outline phase back to back; missing means off. */
  allPhases?: boolean
  /** undefined: pick the default; null: a new task. */
  taskDir?: string | null
  task: string
  /** When each phase was started, per task directory (`''` for a new task). */
  launched: Record<string, Record<string, number>>
  /** When a new task whose prompt named no directory first started; a relaunch keeps it. */
  newTaskAt?: number
  /** The phase this plugin started last, so auto-advance moves on only once it is done. */
  last?: { phase: string; at: number }
  /** When an agent in this workspace last reported done. */
  doneAt?: number
  /** false keeps this workspace off the galaxy; missing means on. galaxy.ts reads it too. */
  galaxy?: boolean
}

/** How often a waiting workspace is checked, since chats may send no `done` event. */
const POLL_MS = 5_000
/** Stops the poll timer while it runs; at module level so `deactivate` can reach it. */
let stopPolling: (() => void) | null = null
/** The galaxy sync; at module level so `deactivate` can stop it. */
let sync: GalaxySync | null = null

/** What storage may hold: older versions saved `autoAdvance` as one boolean. */
type StoredConfig = Partial<Omit<WorkspaceConfig, 'autoAdvance'>> & {
  autoAdvance?: Record<string, boolean> | boolean
}

const DEFAULT_CONFIG: WorkspaceConfig = {
  autoAdvance: {},
  task: '',
  launched: {}
}

/** Whether the phase may start the one after it on its own in this workspace. */
const advances = (config: WorkspaceConfig, id: string) =>
  !!phaseById(id)?.autoAdvance && config.autoAdvance[id] !== false

const shortBranch = (branch: string | null | undefined) => (branch ?? '').replace(/^refs\/heads\//, '')

function failure(message: string): Error {
  return Object.assign(new Error(message), { code: 'action_failed' })
}

/** `rel` below `base`, both relative with `/`; `a/../b` folds to `b`. */
function under(base: string, rel: string): string {
  const parts: string[] = []
  for (const part of `${base}/${rel}`.split('/')) {
    if (!part || part === '.') continue
    if (part === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}

export default function activate(orca: OrcaWorkerApi): void {
  async function loadConfig(ws: Workspace): Promise<WorkspaceConfig> {
    const stored = (await orca.storage.get(configKey(ws))) as StoredConfig | null
    const { autoAdvance, ...rest } = stored ?? {}
    return {
      ...DEFAULT_CONFIG,
      ...rest,
      // Before per-phase switches, one flag covered every phase.
      autoAdvance:
        typeof autoAdvance === 'boolean'
          ? Object.fromEntries(PHASES.filter((p) => p.autoAdvance).map((p) => [p.id, autoAdvance]))
          : { ...autoAdvance }
    }
  }

  async function saveConfig(ws: Workspace, config: WorkspaceConfig): Promise<void> {
    await orca.storage.set(configKey(ws), config)
  }

  async function workspaces(): Promise<Workspace[]> {
    return (await orca.host.call('workspace.list', {})).workspaces
  }

  async function focusedWorkspace(): Promise<Workspace | null> {
    const context = await orca.host.call('workspace.readContext', {})
    if (!context) return null
    const branch = shortBranch(context.branch)
    const all = await workspaces()
    const sameBranch = all.filter((w) => shortBranch(w.branch) === branch)
    return sameBranch.find((w) => w.name === context.displayName) ?? sameBranch[0] ?? null
  }

  /** The task directory in use: the chosen one, the branch's, the newest, or a new task. A new
   *  task whose first launch named no directory follows the one the skill has written to since:
   *  the branch's first, then the newest. */
  function pickTaskDir(ws: Workspace, config: WorkspaceConfig, found: TaskDir[], roots: string[]): string | null {
    if (config.taskDir && found.some((d) => d.dir === config.taskDir)) return config.taskDir
    const branch = shortBranch(ws.branch).replaceAll('/', '-')
    const branchDir = (pool: TaskDir[]) =>
      roots.map((root) => `${root}/${branch}`).find((dir) => pool.some((d) => d.dir === dir))
    if (config.taskDir !== null) return branchDir(found) ?? found[0]?.dir ?? null
    const started = config.newTaskAt ?? Math.min(...Object.values(config.launched[''] ?? {}))
    if (!Number.isFinite(started)) return null
    const since = found.filter((d) => d.mtime >= started)
    const picked = branchDir(since) ?? since[0]?.dir
    if (picked || config.newTaskAt !== undefined) return picked ?? null
    // Saved before the first launch time was kept: a relaunch moved the launch time on, and
    // editing a document leaves its directory's mtime alone, so fall back to the branch's.
    return branchDir(found) ?? null
  }

  /** Creates a task directory. In a multi-repo task folder, a `.agents` folder it creates gets a
   *  `.gitignore` of `*`, since the RPI authors advise against committing the documents; an
   *  existing one, and any outside a task folder, is left alone. */
  async function createTaskDir(ws: Workspace, dir: string): Promise<void> {
    const agents = join(ws.path, '.agents')
    const fresh =
      dir.startsWith('.agents/') && (await taskRoot(ws.path)) !== ws.path && !(await exists(agents))
    await mkdir(join(ws.path, dir), { recursive: true })
    if (fresh) await writeFile(join(agents, '.gitignore'), '*\n')
  }

  /** `.agents/artifacts/<slug>`, or with `-2`, `-3` … when that is taken. */
  async function freeTaskDir(ws: Workspace, slug: string): Promise<string> {
    const base = `${ROOTS[0]}/${slug}`
    let dir = base
    for (let n = 2; await exists(join(ws.path, dir)); n++) dir = `${base}-${n}`
    return dir
  }

  async function computeState(ws: Workspace | null): Promise<RunnerState> {
    return (await inspect(ws)).state
  }

  /** The state, plus the directory the next prompt names: the task directory, or for a new task
   *  of a workflow that needs one, the directory the launch will create. */
  async function inspect(ws: Workspace | null): Promise<{ state: RunnerState; promptDir: string | null }> {
    const agent = await agentKind(orca)
    const workflow = findWorkflow(undefined)
    const empty: RunnerState = {
      workspace: null,
      workflows: workflowsFor(agent).map((w) => ({ id: w.id, name: w.name, description: w.description })),
      workflowId: workflow.id,
      autoAdvance: {},
      taskDirs: [],
      taskDir: null,
      task: '',
      phases: [],
      others: [],
      next: null,
      galaxy: true
    }
    if (!ws) return { state: empty, promptDir: null }

    const config = await loadConfig(ws)
    const wf = findWorkflow(config.workflowId, agent)
    const roots = await taskRoots(ws)
    const found = await taskDirs(ws, roots)
    const dirs = found.map((d) => d.dir)
    const taskDir = pickTaskDir(ws, config, found, roots)
    const slug = taskSlug(shortBranch(ws.branch), config.task)
    // Where the agent starts, relative to which the prompt names paths; '' outside a task folder.
    const base = relativePosix(await taskRoot(ws.path), ws.path)
    // A task folder's agent starts above the workspace, so a new task gets a directory inside
    // the workspace, named in the prompt, where Orca can open and comment on its documents.
    const promptDir = taskDir ?? ((wf.needsTaskDir || base) && slug ? await freeTaskDir(ws, slug) : null)
    const files = await documents(ws, taskDir)
    const launched = await withOutlineDone(ws, taskDir, files, config.launched[taskDir ?? ''] ?? {})
    // EGM saves the design outside the task directory, under a name the prompt sets.
    const design = taskDir && (await exists(join(ws.path, designPath(taskDir)))) ? designPath(taskDir) : null
    const status = progress(wf, files, launched, design)
    const nextPhase = status.next ? phaseById(status.next) : undefined
    const needsTask = status.next === wf.phases[0]
    // Only an outline has phases to run back to back.
    const hasOutline = wf.phases.includes('structure-outline') && wf.phases.includes('implement')

    const state: RunnerState = {
      ...empty,
      workspace: { name: ws.name, path: ws.path },
      workflowId: wf.id,
      autoAdvance: Object.fromEntries(
        wf.phases.filter((id) => phaseById(id)?.autoAdvance).map((id) => [id, advances(config, id)])
      ),
      ...(hasOutline ? { allPhases: config.allPhases === true } : {}),
      taskDirs: dirs,
      taskDir,
      task: config.task,
      galaxy: config.galaxy !== false,
      phases: status.phases,
      others: status.others,
      next: nextPhase
        ? {
            phase: nextPhase.id,
            title: nextPhase.title,
            needsTask,
            // For a new task this names the directory the launch creates, so the panel shows
            // the prompt that will be sent.
            prompt: nextPhase.prompt({
              sigil: SIGIL[agent] ?? SIGIL.default,
              taskDir: promptDir && under(base, promptDir),
              base,
              flow: describeFlow(wf),
              task: config.task,
              allPhases: hasOutline && config.allPhases === true
            })
          }
        : null
    }
    return { state, promptDir }
  }

  async function updateStatusBar(state: RunnerState): Promise<void> {
    try {
      if (!state.workspace) {
        await orca.host.call('statusBar.update', { id: STATUS_ITEM, visible: false })
      } else if (!state.next) {
        await orca.host.call('statusBar.update', {
          id: STATUS_ITEM,
          visible: true,
          text: 'RPI: all phases started',
          icon: 'check',
          tone: 'success',
          tooltip: 'Every phase of this workflow has started'
        })
      } else {
        await orca.host.call('statusBar.update', {
          id: STATUS_ITEM,
          visible: true,
          text: `RPI ▶ ${state.next.title}`,
          icon: 'play',
          tone: 'accent',
          tooltip: state.next.needsTask
            ? 'Open the RPI Runner panel to describe the task first'
            : `Start: ${state.next.prompt}`
        })
      }
    } catch (error) {
      // The status bar is desktop only; the panel still works without it.
      orca.log(`status bar: ${(error as Error).message}`)
    }
  }

  /** Recomputes the state, tells open panels and refreshes the status bar. */
  async function refresh(): Promise<RunnerState> {
    const state = await computeState(await focusedWorkspace())
    orca.panels.post('runner.changed', state)
    await updateStatusBar(state)
    return state
  }

  /** Workspaces with a start in progress: a second press (a double click, ⌘+Enter and a click,
   *  or two open panels) must not launch the same phase twice. */
  const starting = new Set<string>()

  /** Starts the next phase of `ws` and answers its title; refuses while one is starting there. */
  async function startNext(ws: Workspace): Promise<string> {
    if (starting.has(ws.path)) throw failure('A phase is already starting in this workspace.')
    starting.add(ws.path)
    try {
      return await launchNext(ws)
    } finally {
      starting.delete(ws.path)
    }
  }

  async function launchNext(ws: Workspace): Promise<string> {
    const { state, promptDir } = await inspect(ws)
    const next = state.next
    if (!next) throw failure('Every phase of this workflow has already started.')
    if (next.needsTask && !state.task.trim()) {
      throw failure('Describe the task in the RPI Runner panel before starting.')
    }
    // A new task whose prompt names its directory: create it, so later phases find it.
    if (!state.taskDir && promptDir) await createTaskDir(ws, promptDir)

    // Record first, so an agent event that lands mid-launch cannot start it twice.
    const config = await loadConfig(ws)
    const at = clock.now()
    const dirKey = promptDir ?? ''
    config.launched = { ...config.launched, [dirKey]: { ...config.launched[dirKey], [next.phase]: at } }
    config.last = { phase: next.phase, at }
    if (promptDir) config.taskDir = promptDir
    // A new task without a directory: keep its first launch, which later ones would overwrite.
    const firstLaunch = !promptDir && config.taskDir === null && config.newTaskAt === undefined
    if (firstLaunch) config.newTaskAt = at
    await saveConfig(ws, config)

    try {
      await launchAgent(orca, ws, next.prompt)
    } catch (error) {
      // Undo the record so the button offers the same phase again.
      const undo = await loadConfig(ws)
      delete undo.launched[dirKey]?.[next.phase]
      delete undo.last
      if (firstLaunch) delete undo.newTaskAt
      await saveConfig(ws, undo)
      await refresh()
      throw failure(`Could not start ${next.title}: ${(error as Error).message}`)
    }
    orca.log(`started ${next.phase} in ${ws.path}`)
    if (advances(config, next.phase)) wait(ws.id)
    await refresh()
    return next.title
  }

  function notify(body: string): void {
    orca.host
      .call('notifications.show', { title: 'RPI Runner', body })
      .catch((error: Error) => orca.log(`notification: ${error.message}`))
  }

  /** The newest modification time among `files` in the task directory, or null for none. */
  async function newestMtime(ws: Workspace, taskDir: string | null, files: string[]): Promise<number | null> {
    if (!taskDir || !files.length) return null
    const times = await Promise.all(
      files.map(async (f) => {
        try {
          return (await stat(join(ws.path, taskDir, f))).mtimeMs
        } catch {
          return 0
        }
      })
    )
    return Math.max(...times)
  }

  /** Auto-advance: start the next phase if the one this plugin started last needs no sign-off and
   *  its document is finished, meaning a `done` event arrived after its last edit or it has been
   *  unchanged for QUIET_MS. `doneAt` records such an event first. Stops polling the workspace
   *  once waiting can no longer change the answer. */
  async function maybeAdvance(workspaceId: string, doneAt?: number): Promise<void> {
    const ws = (await workspaces()).find((w) => w.id === workspaceId)
    if (!ws) return unwait(workspaceId)
    const config = await loadConfig(ws)
    if (doneAt !== undefined) {
      config.doneAt = doneAt
      await saveConfig(ws, config)
    }
    if (!config.last || !advances(config, config.last.phase)) return unwait(ws.id)
    const state = await computeState(ws)
    const phase = state.phases.find((p) => p.id === config.last?.phase)
    if (phase?.status !== 'done' || !state.next || state.next.phase === config.last.phase) return
    const newest = await newestMtime(ws, state.taskDir, phase.docs)
    if (newest === null) return
    const finished = (config.doneAt ?? -Infinity) >= newest || clock.now() - newest >= QUIET_MS
    if (!finished) return
    // startNext waits again if the next phase auto-advances too.
    unwait(ws.id)
    try {
      notify(`Started ${await startNext(ws)}`)
    } catch (error) {
      const message = (error as Error).message
      orca.log(`auto-advance: ${message}`)
      notify(message)
    }
  }

  let queue = Promise.resolve()
  /** Runs maybeAdvance one call at a time, so two triggers cannot both launch. */
  const advance = (workspaceId: string, doneAt?: number): Promise<void> =>
    (queue = queue
      .then(() => maybeAdvance(workspaceId, doneAt))
      .catch((error: Error) => orca.log(`auto-advance: ${error.message}`)))

  /** Workspaces whose last started phase may advance on its own; polled while any are left. */
  const waiting = new Set<string>()

  function wait(workspaceId: string): void {
    waiting.add(workspaceId)
    stopPolling ??= clock.every(POLL_MS, tick)
  }

  function unwait(workspaceId: string): void {
    waiting.delete(workspaceId)
    if (waiting.size || !stopPolling) return
    stopPolling()
    stopPolling = null
  }

  function tick(): Promise<unknown> {
    return Promise.all([...waiting].map((id) => advance(id)))
  }

  orca.panels.handle('runner.state', () => refresh())

  orca.panels.handle('runner.configure', async (input) => {
    const ws = await focusedWorkspace()
    if (!ws) return computeState(null)
    const config = await loadConfig(ws)
    if (input.workflowId !== undefined) config.workflowId = input.workflowId
    if (input.autoAdvance) config.autoAdvance = { ...config.autoAdvance, ...input.autoAdvance }
    if (input.allPhases !== undefined) config.allPhases = input.allPhases
    if (input.taskDir !== undefined) {
      config.taskDir = input.taskDir
      delete config.newTaskAt
    }
    // A new task starts afresh, not following the directory of an earlier one.
    if (input.taskDir === null) delete config.launched['']
    if (input.task !== undefined) config.task = input.task
    const galaxyChanged = input.galaxy !== undefined && input.galaxy !== (config.galaxy !== false)
    if (input.galaxy !== undefined) config.galaxy = input.galaxy
    await saveConfig(ws, config)
    // Turned on after a launch: the phase already running may still advance.
    if (Object.values(input.autoAdvance ?? {}).includes(true)) wait(ws.id)
    // Takes the workspace off the galaxy, or puts it back, now rather than at the next scan.
    if (galaxyChanged) void sync?.onWorkspaceChanged(ws.path)
    return refresh()
  })

  orca.panels.handle('runner.start', async (input) => {
    const ws = await focusedWorkspace()
    if (!ws) throw failure('Focus a workspace first.')
    if (input.task !== undefined) {
      const config = await loadConfig(ws)
      await saveConfig(ws, { ...config, task: input.task })
    }
    const started = await startNext(ws)
    return { started, state: await computeState(ws) }
  })

  // Only a name the current state lists, so the panel cannot open an arbitrary path. The design
  // doc is listed relative to the workspace; everything else relative to the task directory.
  orca.panels.handle('runner.open', async ({ file }) => {
    const ws = await focusedWorkspace()
    if (!ws) throw failure('Focus a workspace first.')
    const state = await computeState(ws)
    const known = [...state.phases.flatMap((p) => p.docs), ...state.others]
    if (!state.taskDir || !known.includes(file)) {
      throw failure(`${file} is not a file of this task.`)
    }
    const path = file === designPath(state.taskDir) ? file : `${state.taskDir}/${file}`
    if (!path.startsWith('../')) {
      await orca.host.call('editor.open', { workspaceId: ws.id, path })
      return null
    }
    // A document at a multi-repo task root, above the workspace: Orca opens only files inside a
    // workspace's own checkout, so it opens in the system's default app.
    const full = join(ws.path, path)
    const opener = system.platform() === 'linux' ? 'xdg-open' : 'open'
    try {
      await cli.run(opener, [full])
    } catch (error) {
      throw failure(`Could not open ${full}: ${(error as Error).message}`)
    }
    return null
  })

  orca.commands.register('startNext', async () => {
    const ws = await focusedWorkspace()
    if (!ws) return 'Focus a workspace first.'
    try {
      return `Started ${await startNext(ws)}.`
    } catch (error) {
      return (error as Error).message
    }
  })

  orca.events.on('workspace.changed', async () => {
    await refresh()
  })

  orca.events.on('agent.status.changed', async (event) => {
    const state = event.mainAgent?.state ?? event.state
    // `workspaceListId` (host API 1.7) is the id `workspace.list` uses, which both handlers look up;
    // `workspaceId` can differ from it, so it is only the fallback for older hosts.
    const workspaceId = event.workspaceListId ?? event.workspaceId
    // The planet shows an agent working as soon as one starts.
    if (state !== 'done') {
      if (workspaceId) await galaxy.onAgentState(workspaceId, state)
      return
    }
    const outcome = event.mainAgent?.outcome
    if (outcome && outcome !== 'success' && outcome !== 'unconfirmed') return
    // Recording the time inside the queue keeps it from overwriting a launch being recorded.
    if (workspaceId) await advance(workspaceId, event.receivedAt)
    // The agent may have written a document: redraw.
    await refresh()
    if (workspaceId) await galaxy.onAgentDone(workspaceId, event.receivedAt)
  })

  // A no-op while "Sync to galaxy server" is off or the URL or key is missing.
  sync?.stop()
  /** Start <phase> pressed on the galaxy: only what the panel's Start button would start now, in
   *  that worktree and task directory; anything else is refused with the reason, shown there. */
  async function startFromGalaxy(ws: Workspace, taskDir: string, phase: string): Promise<string> {
    const { state } = await inspect(ws)
    const name = phaseById(phase)?.title ?? phase
    if (state.taskDir !== taskDir) {
      throw failure(`RPI Runner follows ${state.taskDir ?? 'a new task'} in this worktree, not ${taskDir}; pick it in the RPI Runner panel.`)
    }
    if (!state.next) throw failure('Every phase of this task has already started.')
    if (state.next.phase !== phase) throw failure(`${name} is not the next phase; RPI Runner offers ${state.next.title}.`)
    if (state.next.needsTask && !state.task.trim()) throw failure(`${name} needs a task description; start it in the RPI Runner panel.`)
    return startNext(ws)
  }

  const galaxy = (sync = startGalaxySync(orca, { startPhase: startFromGalaxy }))

  orca.events.on('workspace.created', (event) => galaxy.onWorkspaceCreated(event.path))
  orca.events.on('workspace.removed', (event) => galaxy.onWorkspaceRemoved(event.path))

  void refresh()
}

export function deactivate(): void {
  stopPolling?.()
  stopPolling = null
  sync?.stop()
  sync = null
}
