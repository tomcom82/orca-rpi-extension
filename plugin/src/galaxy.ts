// Syncs every worktree's task directories to the galaxy server: documents and task state go up
// whenever they change, and a removed worktree closes its tasks. Reviews come back down: every
// 10 s the inbox is polled, and a sent review is written to `<taskDir>/reviews/`, handed to a new
// iterate chat in the worktree once no agent there is working, and marked resolved when that chat
// finishes with the document changed. Off by default: while "Sync to galaxy server" is off, or the
// URL or API key is missing, nothing here fetches or sets a timer. All server work runs on one
// serial queue, so two triggers never send the same task twice or launch the same review twice.
// A task's result link comes from the worktree too: once its PR phase has started, it is asked every
// two minutes until known: first the PR Orca linked to the worktree (`orca worktree list`), which
// needs no `gh` login, then `gh pr view`; an EGM task links its design doc on the
// galaxy. Only one review per worktree is with an agent at a time; the next waits for its done.
// Start <phase> on the website comes the same way: each inbox poll reads the waiting Start requests,
// and the worker's `startPhase` starts the phase exactly as the panel's Start button would, or says
// why not; the answer goes back to the server.
import type { OrcaWorkerApi } from 'orca/worker'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DOC_NAME_PATTERN,
  GALAXY_PROTOCOL,
  PHASE_ID_PATTERN,
  PROTOCOL_HEADER,
  TASK_ID_PATTERN,
  type Review,
  type StartRequest,
  type TaskState
} from './galaxy-protocol'
import type { GalaxyLogEntry, GalaxyStatus } from './protocol'
import { cli, clock, configKey, documents, exists, launchAgent, orcaPath, taskDirs, taskRoots, withOutlineDone, type Workspace } from './tasks'
import { classify, designPath, findWorkflow, phaseById, progress, readyPhase, WORKFLOWS, type Progress, type Workflow } from './workflows'

/** The network; tests replace it, as worker.test.ts replaces `cli` and `clock`. */
export const http = { fetch: (url: string, init?: RequestInit) => fetch(url, init) }

/** How often every worktree is scanned while the sync runs. */
export const SCAN_MS = 15_000
/** How often the inbox is asked for sent reviews. */
export const INBOX_MS = 10_000
/** How long one request may take. */
const TIMEOUT_MS = 15_000
/** The server refuses larger bodies. */
const MAX_DOC_BYTES = 2 * 1024 * 1024
/** How long `gh pr view` may take, and how long until it is asked again after it named no PR. */
const GH_TIMEOUT_MS = 10_000
export const PR_RETRY_MS = 120_000
/** How long `git remote get-url` may take. */
const GIT_TIMEOUT_MS = 10_000
/** How many sync events the Galaxy tab's log keeps. */
export const LOG_SIZE = 20

export const SETTING_SYNC = 'galaxySync'
export const SETTING_URL = 'galaxyUrl'
export const SECRET_KEY = 'galaxyKey'

/** Per task directory in plugin storage: its id and what the server already has. */
type TaskRecord = {
  id: string
  path: string
  taskDir: string
  /** SHA-256 per document the server holds. */
  hashes: Record<string, string>
  /** The state last accepted by the server; null before the first PUT. */
  sent: TaskState | null
  /** The server refuses writes to it (closed elsewhere, or another owner's). */
  refused?: boolean
  /** The pull request `gh` found for the worktree; asked no more once known. */
  pr?: string
  /** When `gh pr view` last named no PR; asked again PR_RETRY_MS later. */
  prTriedAt?: number
}
const RECORD_PREFIX = 'galaxy:task:'
const recordKey = (path: string, taskDir: string) => `${RECORD_PREFIX}${path}:${taskDir}`
/** The key's name as the server last answered it. */
const OWNER_KEY = 'galaxy:owner'

/** A review from the inbox on its way through the worktree, in plugin storage until settled. */
type PendingReview = {
  id: string
  taskId: string
  path: string
  taskDir: string
  doc: string
  /** The review's comment ids. */
  ids: string[]
  /** The review file, relative to the workspace. */
  file: string
  /** When the iterate chat was launched; null while waiting for the worktree's agents. */
  launchedAt: number | null
  /** SHA-256 of the document at launch; null when it was missing. */
  docHash: string | null
  /** The server has the comments as delivered. */
  delivered: boolean
  /** The chat finished with the document changed; `resolved` still to post. */
  resolving?: boolean
}
const REVIEW_PREFIX = 'galaxy:review:'

/** A row of `workspace.list`. */
type ListedWorkspace = Workspace & { project?: string | null; projectId?: string | null; hostId: string | null }

type Conf = { url: string; key: string }

/** A failure that ends the round: the key or protocol is refused, or the server is unreachable. */
class Fatal extends Error {}
/** The sync was stopped or reconfigured while a job ran. */
class Stopped extends Error {}

/** What the sync needs from the worker. */
export type GalaxyHooks = {
  /** Starts `phase` of `taskDir` in `ws` as the panel's Start button would, answering its title;
   *  throws with the reason when that is not the phase RPI Runner would start there now. */
  startPhase(ws: Workspace, taskDir: string, phase: string): Promise<string>
}

/** A Start request handled, its answer not yet accepted by the server. */
type StartAnswer = { state: 'started' | 'refused'; reason: string | null }
const START_PREFIX = 'galaxy:start:'

export type GalaxySync = {
  stop(): void
  onAgentDone(workspaceId: string, at: number): Promise<void>
  /** An agent's state changed in the workspace: send its tasks' `working` flag now, not at the next
   *  scan. Repeats of the same state send nothing. */
  onAgentState(workspaceId: string, state: string): Promise<void>
  onWorkspaceCreated(path: string): Promise<void>
  onWorkspaceRemoved(path: string): Promise<void>
  /** The workspace's "Sync this workspace" switch changed: close its tasks or send them. */
  onWorkspaceChanged(path: string): Promise<void>
  /** Resolves once queued work, and work it queued, is done. */
  idle(): Promise<void>
}

let current: GalaxySync | null = null

/** Waits for the running sync's queue; tests use it after events and requests. */
export function idle(): Promise<void> {
  return current?.idle() ?? Promise.resolve()
}

/** The URL of PR `number` on the GitHub repository of Orca project `projectId` (`github:owner/repo`);
 *  null for any other host, or when there is no linked PR. */
export function linkedPrUrl(projectId: unknown, number: unknown): string | null {
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) return null
  const repo = typeof projectId === 'string' ? /^github:([A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*)$/.exec(projectId)?.[1] : undefined
  return repo ? `https://github.com/${repo}/pull/${number}` : null
}

/** A remote URL without its `user:token@`, so no secret leaves the machine. The scp form's `git@`
 *  holds no secret and stays. */
export function withoutLogin(url: string): string {
  // Up to the last `@` before the path, so a password with a bare `@` goes too.
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, '$1')
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const trimSlash = (url: string) => url.trim().replace(/\/+$/, '')
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function startGalaxySync(orca: OrcaWorkerApi, hooks?: GalaxyHooks): GalaxySync {
  /** Set while syncing; a new object on each start, so jobs of an old one stop. */
  let conf: Conf | null = null
  let stopTimer: (() => void) | null = null
  let disposed = false
  let lastError: string | null = null
  let posted: GalaxyStatus | null = null
  /** When an agent last reported done, per workspace id. */
  const doneAt = new Map<string, number>()
  /** The agent state last seen per workspace id, so a repeated event rescans nothing. */
  const agentState = new Map<string, string>()
  /** The `origin` URL per worktree path, once git named one. */
  const origins = new Map<string, string>()
  /** Recent sync events for the Galaxy tab, newest first. */
  const log: GalaxyLogEntry[] = []
  /** What the log last said about the connection, so restarting with the same server and key
   *  (Connect pressed again) adds no lines. */
  let announced: { off: boolean; url: string | null; owner: string | null } = { off: false, url: null, owner: null }

  /** Writes to the plugin log and to the Galaxy tab's log; a repeat of the newest entry counts up. */
  function note(level: GalaxyLogEntry['level'], message: string): void {
    orca.log(`galaxy: ${message}`)
    const newest = log[0]
    if (newest && newest.level === level && newest.message === message) {
      newest.at = clock.now()
      newest.count++
    } else {
      log.unshift({ at: clock.now(), level, message, count: 1 })
      log.length = Math.min(log.length, LOG_SIZE)
    }
    void publish()
  }

  let queue: Promise<void> = Promise.resolve()
  function enqueue(job: () => Promise<void>): Promise<void> {
    const run = queue.then(job).catch((error: Error) => {
      if (error instanceof Stopped) return
      note('error', error.message)
      return setError(error.message)
    })
    queue = run
    return run
  }

  async function readConf(): Promise<Conf | null> {
    if ((await orca.settings.get(SETTING_SYNC)) !== true) return null
    const url = await orca.settings.get(SETTING_URL)
    if (typeof url !== 'string' || !trimSlash(url)) return null
    const key = await orca.secrets.get(SECRET_KEY)
    return key ? { url: trimSlash(url), key } : null
  }

  /** Why readConf() found nothing to sync with, for the log. */
  async function offReason(): Promise<string> {
    const s = await status()
    if (!s.switchedOn) return '"Sync to galaxy server" is off in the settings'
    if (!trimSlash(s.url)) return 'no galaxy server URL is set'
    return 'no API key is saved; paste one in the Galaxy tab'
  }

  async function status(): Promise<GalaxyStatus> {
    const url = await orca.settings.get(SETTING_URL)
    const switchedOn = (await orca.settings.get(SETTING_SYNC)) === true
    let hasKey = false
    try {
      hasKey = !!(await orca.secrets.get(SECRET_KEY))
    } catch {
      // No OS key store: the key cannot be saved, so there is none.
    }
    const owner = await orca.storage.get(OWNER_KEY)
    return {
      enabled: conf !== null,
      switchedOn,
      hasKey,
      url: typeof url === 'string' ? url : '',
      owner: typeof owner === 'string' ? owner : null,
      error: lastError,
      log: log.map((entry) => ({ ...entry }))
    }
  }

  /** Tells open panels, when the status changed. */
  async function publish(): Promise<void> {
    const next = await status()
    if (same(next, posted)) return
    posted = next
    orca.panels.post('galaxy.changed', next)
  }

  async function setError(message: string | null): Promise<void> {
    if (lastError === message) return
    lastError = message
    // After a failure, the next successful connect is worth a line again.
    if (message) announced = { ...announced, owner: null }
    await publish()
  }

  async function setOwner(owner: string): Promise<void> {
    if ((await orca.storage.get(OWNER_KEY)) === owner) return
    await orca.storage.set(OWNER_KEY, owner)
    await publish()
  }

  /** One request to the server as `c`; refused keys, protocol and network failures are Fatal. */
  async function call(c: Conf, method: string, path: string, body?: string, contentType?: string): Promise<Response> {
    if (conf !== c) throw new Stopped()
    const headers: Record<string, string> = {
      Authorization: `Bearer ${c.key}`,
      [PROTOCOL_HEADER]: String(GALAXY_PROTOCOL)
    }
    if (contentType) headers['Content-Type'] = contentType
    let res: Response
    try {
      res = await http.fetch(`${c.url}/api${path}`, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch (error) {
      throw new Fatal(`Could not reach ${c.url}: ${(error as Error).message}`)
    }
    if (conf !== c) throw new Stopped()
    if (res.status === 401) throw new Fatal(`The server refused the API key: ${await reason(res)}`)
    if (res.status === 426) throw new Fatal(`The server speaks another protocol: ${await reason(res)}`)
    return res
  }

  async function reason(res: Response): Promise<string> {
    try {
      const body = (await res.json()) as { error?: unknown }
      if (typeof body.error === 'string') return body.error
    } catch {
      // Not JSON.
    }
    return `HTTP ${res.status}`
  }

  const taskPath = (id: string) => `/tasks/${encodeURIComponent(id)}`

  async function records(): Promise<{ key: string; record: TaskRecord }[]> {
    const keys = (await orca.storage.keys()).filter((k) => k.startsWith(RECORD_PREFIX))
    const found = await Promise.all(keys.map(async (key) => ({ key, record: (await orca.storage.get(key)) as TaskRecord | null })))
    return found.filter((f): f is { key: string; record: TaskRecord } => !!f.record)
  }

  /** Closes a task on the server and forgets it, so a reused worktree path starts a new task. */
  async function close(c: Conf, key: string, record: TaskRecord): Promise<void> {
    const res = await call(c, 'POST', `${taskPath(record.id)}/close`)
    // 404: the server never had it.
    if (res.ok || res.status === 404) {
      await orca.storage.delete(key)
      for (const review of await pendingReviews()) if (review.taskId === record.id) await forgetReview(review)
      note('info', `closed ${record.taskDir} of ${record.path}`)
    } else {
      throw new Error(`Could not close ${record.taskDir}: ${await reason(res)}`)
    }
  }

  async function listWorkspaces(): Promise<{ workspaces: ListedWorkspace[]; truncated: boolean }> {
    return orca.host.call('workspace.list', {})
  }

  /** Project paths: their main checkouts never become planets. */
  async function listProjects(): Promise<{ id: string; name: string; path: string }[]> {
    try {
      return (await orca.host.call('project.list', {})).projects
    } catch (error) {
      note('error', `project.list: ${(error as Error).message}`)
      return []
    }
  }

  const norm = (path: string) => path.replace(/[\\/]+$/, '')

  function syncable(ws: ListedWorkspace, projects: { path: string }[]): boolean {
    // Files of a workspace on another host are not on this disk.
    if (ws.hostId !== null && ws.hostId !== 'local') return false
    return !projects.some((p) => norm(p.path) === norm(ws.path))
  }

  function projectName(ws: ListedWorkspace, projects: { id: string; name: string }[]): string {
    return ws.project || projects.find((p) => p.id === ws.projectId)?.name || ws.name
  }

  /** The workflow the documents fit best; the workspace's chosen one wins a tie. */
  function pickWorkflow(configured: string | undefined, files: string[], design: string | null): Workflow {
    const score = (wf: Workflow) =>
      files.filter((f) => {
        const id = classify(f)
        return id !== null && wf.phases.includes(id)
      }).length + (design && wf.phases.some((id) => phaseById(id)?.design) ? 1 : 0)
    const preferred = findWorkflow(configured)
    return WORKFLOWS.reduce((best, wf) => (score(wf) > score(best) ? wf : best), preferred)
  }

  async function mtime(path: string): Promise<number> {
    try {
      return (await stat(path)).mtimeMs
    } catch {
      return 0
    }
  }

  /** The worktree's pull request: the one Orca linked to it, else the one `gh pr view` names; null
   *  when neither knows one. */
  async function pullRequest(ws: ListedWorkspace): Promise<string | null> {
    return (await linkedPullRequest(ws)) ?? (await ghPullRequest(ws))
  }

  /** The PR Orca linked to the worktree, on its project's GitHub repository. The plugin API's
   *  `workspace.list` has no `linkedPR`, so it comes from the `orca` CLI, as launches do. */
  async function linkedPullRequest(ws: ListedWorkspace): Promise<string | null> {
    try {
      const out = JSON.parse(await cli.run(await orcaPath(orca), ['worktree', 'list', '--json'], undefined, GH_TIMEOUT_MS)) as {
        result?: { worktrees?: { path?: unknown; projectId?: unknown; linkedPR?: unknown }[] }
      }
      const tree = out.result?.worktrees?.find((w) => typeof w.path === 'string' && norm(w.path) === norm(ws.path))
      return linkedPrUrl(tree?.projectId, tree?.linkedPR)
    } catch {
      // No CLI, or an answer it could not parse: `gh` may still know.
      return null
    }
  }

  /** The worktree's pull request as `gh pr view` names it; null without `gh`, a login or a PR. */
  async function ghPullRequest(ws: ListedWorkspace): Promise<string | null> {
    try {
      const url = (JSON.parse(await cli.run('gh', ['pr', 'view', '--json', 'url'], ws.path, GH_TIMEOUT_MS)) as { url?: unknown }).url
      return typeof url === 'string' && /^https?:\/\//.test(url) ? url : null
    } catch {
      // Asked again next scan.
      return null
    }
  }

  /** The worktree's `origin` URL, as `git remote get-url` gives it (with `insteadOf` rewrites)
   *  and without login; null when git fails. Cached per path; a failure is asked again next scan. */
  async function originUrl(ws: ListedWorkspace): Promise<string | null> {
    const known = origins.get(ws.path)
    if (known !== undefined) return known
    try {
      const url = withoutLogin((await cli.run('git', ['remote', 'get-url', 'origin'], ws.path, GIT_TIMEOUT_MS)).trim())
      if (!url) return null
      origins.set(ws.path, url)
      return url
    } catch {
      // No git, no repository or no `origin`: the server falls back to the project name.
      return null
    }
  }

  /** Where the task's outcome lives: its pull request once the PR phase has started and `gh` knows
   *  it, else, once implement or the PR has started, the design doc (`designDoc`, as sent) on the
   *  galaxy for a workflow with one. */
  async function resultOf(
    c: Conf,
    ws: ListedWorkspace,
    record: TaskRecord,
    wf: Workflow,
    status: Progress,
    designDoc: string | null
  ): Promise<TaskState['result']> {
    const prStarted = status.phases.some((p) => p.id === 'pr' && p.launchedAt !== undefined)
    // Each try runs on the serial queue, so a slow `gh` is asked rarely, not on every scan.
    if (!record.pr && prStarted && clock.now() - (record.prTriedAt ?? -Infinity) >= PR_RETRY_MS) {
      const url = await pullRequest(ws)
      if (url) {
        record.pr = url
        delete record.prTriedAt
      } else {
        record.prTriedAt = clock.now()
      }
    }
    if (record.pr) return { kind: 'pr', url: record.pr }
    // A finished task links its outcome: the design is final once implement (or the PR) started.
    const finished = status.phases.some((p) => (p.id === 'egm-implement' || p.id === 'pr') && p.launchedAt !== undefined)
    if (designDoc && finished && wf.phases.some((id) => phaseById(id)?.design)) {
      return { kind: 'doc', url: `${c.url}/#/tasks/${encodeURIComponent(record.id)}/docs/${encodeURIComponent(designDoc)}` }
    }
    return null
  }

  /** The state to send for `taskDir`: phase, ready flag, result and documents. */
  async function taskState(
    c: Conf,
    ws: ListedWorkspace,
    record: TaskRecord,
    project: string,
    remote: string | null,
    files: string[],
    docs: string[],
    designDoc: string | null
  ): Promise<TaskState> {
    const taskDir = record.taskDir
    const config = (await orca.storage.get(configKey(ws))) as {
      workflowId?: string
      launched?: Record<string, Record<string, number>>
      doneAt?: number
    } | null
    const design = (await exists(join(ws.path, designPath(taskDir)))) ? designPath(taskDir) : null
    const wf = pickWorkflow(config?.workflowId, files, design)
    const launched = await withOutlineDone(ws, taskDir, files, config?.launched?.[taskDir] ?? {})
    const status = progress(wf, files, launched, design)
    const furthestAt = status.phases.map((p) => p.status).lastIndexOf('done')
    const furthest = status.phases[furthestAt]
    let newest: number | null = null
    if (furthest?.docs.length) {
      const times = await Promise.all(
        furthest.docs.map((f) => mtime(f === design ? join(ws.path, f) : join(ws.path, taskDir, f)))
      )
      newest = Math.max(...times)
    }
    const startedSince = status.phases.slice(furthestAt + 1).some((p) => p.launchedAt !== undefined)
    const done = Math.max(doneAt.get(ws.id) ?? -Infinity, config?.doneAt ?? -Infinity)
    // While a review is with the agent, the document is being revised: not ready.
    const pending = await pendingReviews()
    const reviewing = pending.some((r) => r.path === ws.path && r.taskDir === taskDir && r.launchedAt !== null && !r.resolving)
    const ready = reviewing ? null : readyPhase(wf, status, Number.isFinite(done) ? done : null, newest, clock.now(), startedSince)
    // A review chat just launched may not report working yet; it counts from its launch.
    const reviewChat = pending.find((r) => r.path === ws.path && r.launchedAt !== null && !r.resolving)
    const working = !!reviewChat || (await agentWorking(ws)) === true
    // What it works on: the reviewed document's phase, else the phase launched last here.
    // Real launches only: withOutlineDone's implement time is the outline's, not a launch.
    const lastLaunched = Object.entries(config?.launched?.[taskDir] ?? {}).sort(([, a], [, b]) => b - a)[0]?.[0] ?? null
    const workingOn = !working
      ? null
      : reviewChat?.taskDir === taskDir
        ? classify(reviewChat.doc)
        : reviewChat
          ? null
          : lastLaunched
    return {
      project,
      remote,
      worktree: ws.name,
      branch: ws.branch,
      taskDir,
      workflow: wf.id,
      phase: furthest?.id ?? null,
      ready: ready !== null,
      working,
      workingOn,
      result: await resultOf(c, ws, record, wf, status, designDoc),
      docs
    }
  }

  /** PUTs the task state; false when the server refuses the task for good. */
  async function putState(c: Conf, record: TaskRecord, state: TaskState): Promise<boolean> {
    const res = await call(c, 'PUT', taskPath(record.id), JSON.stringify(state), 'application/json')
    if (res.status === 409 || res.status === 403) {
      note('error', `${record.taskDir} of ${record.path}: ${await reason(res)}; no longer sent`)
      record.refused = true
      return false
    }
    if (!res.ok) throw new Error(`Could not send ${record.taskDir}: ${await reason(res)}`)
    const body = (await res.json()) as { owner?: unknown }
    if (typeof body.owner === 'string') await setOwner(body.owner)
    // A task new to the server, as after a server reset, has none of its documents yet.
    if (res.status === 201) record.hashes = {}
    record.sent = state
    return true
  }

  async function syncTask(c: Conf, ws: ListedWorkspace, project: string, taskDir: string): Promise<void> {
    const key = recordKey(ws.path, taskDir)
    const stored = (await orca.storage.get(key)) as TaskRecord | null
    if (stored?.refused) return
    const files = await documents(ws, taskDir)
    const texts = new Map<string, string>()
    async function add(name: string, path: string): Promise<boolean> {
      try {
        const text = await readFile(path, 'utf8')
        if (new TextEncoder().encode(text).length <= MAX_DOC_BYTES) texts.set(name, text)
        else note('error', `${name} is over ${MAX_DOC_BYTES} bytes; not sent`)
      } catch {
        // Missing, or removed while scanning.
      }
      return texts.has(name)
    }
    for (const name of files.filter((f) => DOC_NAME_PATTERN.test(f)).sort()) await add(name, join(ws.path, taskDir, name))
    // EGM's design doc lives outside the task directory, in docs/designs/; it goes up under its
    // file name, unless a task document already has that name.
    const designName = designPath(taskDir).split('/').pop() ?? ''
    const designDoc =
      DOC_NAME_PATTERN.test(designName) && !texts.has(designName) && (await add(designName, join(ws.path, designPath(taskDir))))
        ? designName
        : null
    // Only task directories with documents become planets.
    if (!texts.size && !stored) return
    const record: TaskRecord = stored
      ? { ...stored, hashes: { ...stored.hashes } }
      : { id: randomUUID(), path: ws.path, taskDir, hashes: {}, sent: null }
    const state = await taskState(c, ws, record, project, await originUrl(ws), files, [...texts.keys()], designDoc)

    try {
      // The server takes documents only for a task it knows.
      if (!record.sent && !(await putState(c, record, state))) return
      for (const [name, text] of texts) {
        const hash = sha256(text)
        if (record.hashes[name] === hash) continue
        const res = await call(c, 'PUT', `${taskPath(record.id)}/docs/${encodeURIComponent(name)}`, text, 'text/markdown; charset=utf-8')
        if (res.status === 409 || res.status === 403) {
          record.refused = true
          return
        }
        if (res.status === 404) {
          // The server lost the task: send the state again next round.
          record.sent = null
          return
        }
        if (!res.ok) throw new Error(`Could not send ${name}: ${await reason(res)}`)
        record.hashes[name] = hash
      }
      for (const name of Object.keys(record.hashes)) if (!texts.has(name)) delete record.hashes[name]
      if (!same(record.sent, state)) await putState(c, record, state)
    } finally {
      if (!same(record, stored)) await orca.storage.set(key, record)
    }
  }

  /** "Sync this workspace" in the Galaxy tab, kept with the workspace's other runner settings. */
  async function optedOut(ws: { path: string }): Promise<boolean> {
    const config = (await orca.storage.get(configKey(ws))) as { galaxy?: boolean } | null
    return config?.galaxy === false
  }

  async function scan(c: Conf, ws: ListedWorkspace, projects: { id: string; name: string; path: string }[]): Promise<void> {
    if (!syncable(ws, projects)) return
    if (await optedOut(ws)) {
      // Taken off the galaxy: its tasks close there, and nothing more is sent from it.
      for (const { key, record } of await records()) if (record.path === ws.path) await close(c, key, record)
      return
    }
    const project = projectName(ws, projects)
    for (const { dir } of await taskDirs(ws, await taskRoots(ws))) await syncTask(c, ws, project, dir)
  }

  /** Scans the workspaces `pick` chooses; clears the error when every request went through. */
  async function scanWhere(c: Conf, pick: (ws: ListedWorkspace) => boolean): Promise<void> {
    const [{ workspaces }, projects] = await Promise.all([listWorkspaces(), listProjects()])
    let failed: string | null = null
    for (const ws of workspaces.filter(pick)) {
      try {
        await scan(c, ws, projects)
      } catch (error) {
        if (error instanceof Fatal || error instanceof Stopped) throw error
        failed = (error as Error).message
        note('error', failed)
      }
    }
    await setError(failed)
  }

  /** Closes the tasks of worktrees Orca no longer lists, as after a removal while Orca was closed. */
  async function closeMissing(c: Conf): Promise<void> {
    const { workspaces, truncated } = await listWorkspaces()
    // A cut-off list would close live tasks.
    if (truncated) return
    const paths = new Set(workspaces.map((w) => w.path))
    for (const { key, record } of await records()) if (!paths.has(record.path)) await close(c, key, record)
  }

  /** Learns whom the key belongs to, so the Galaxy tab can say so before any task is synced. */
  async function whoAmI(c: Conf): Promise<void> {
    const res = await call(c, 'GET', '/me')
    // 404: a server from before /api/me; the owner comes with the first task instead.
    if (!res.ok) return
    const body = (await res.json()) as { owner?: unknown }
    if (typeof body.owner !== 'string') return
    // Logged when the owner is new: a first connect, another key, or after a failure.
    if (announced.owner !== body.owner) note('info', `connected as ${body.owner}`)
    announced = { ...announced, owner: body.owner }
    await setOwner(body.owner)
  }

  // ---------- reviews ----------

  async function pendingReviews(): Promise<PendingReview[]> {
    const keys = (await orca.storage.keys()).filter((k) => k.startsWith(REVIEW_PREFIX))
    const found = await Promise.all(keys.map(async (key) => (await orca.storage.get(key)) as PendingReview | null))
    return found.filter((r): r is PendingReview => !!r)
  }

  const saveReview = (review: PendingReview) => orca.storage.set(`${REVIEW_PREFIX}${review.id}`, review)
  const forgetReview = (review: PendingReview) => orca.storage.delete(`${REVIEW_PREFIX}${review.id}`)

  async function hashFile(path: string): Promise<string | null> {
    try {
      return sha256(await readFile(path, 'utf8'))
    } catch {
      return null
    }
  }

  /** The paragraph a comment points at: its line and those after it, up to a blank line. */
  function paragraphAt(lines: string[], line: number): string | null {
    const out: string[] = []
    for (let i = line - 1; i >= 0 && i < lines.length && out.length < 12; i++) {
      if (!lines[i].trim()) break
      out.push(lines[i])
    }
    return out.length ? out.join('\n') : null
  }

  /** The review file the iterate chat reads: per comment its line, the quoted paragraph, the text. */
  async function reviewText(ws: ListedWorkspace, review: Review, taskDir: string): Promise<string> {
    let lines: string[] = []
    try {
      lines = (await readFile(join(ws.path, taskDir, review.doc), 'utf8')).split(/\r?\n/)
    } catch {
      // The document is gone locally; the comments still say what to change.
    }
    const out = [
      `# Review of ${review.doc}`,
      '',
      `Comments from the galaxy (review ${review.id}, sent ${review.createdAt}). Apply each one to`,
      `\`${review.doc}\` in this task directory and save the document.`
    ]
    review.comments.forEach((comment, i) => {
      // The text the lead saw; the local file only for comments without a quote (older comments, or
      // a server from before quotes).
      const paragraph = comment.quote ?? paragraphAt(lines, comment.paragraphLine)
      out.push('', `## ${i + 1}. Line ${comment.paragraphLine}`, '')
      out.push(paragraph ? paragraph.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n') : '> (this line is no longer in the document)')
      out.push('', comment.text, '', `— ${comment.author}, ${comment.createdAt}`)
    })
    return `${out.join('\n')}\n`
  }

  /** Whether an agent in the worktree is working; null when Orca cannot say. */
  async function agentWorking(ws: ListedWorkspace): Promise<boolean | null> {
    try {
      const { agents } = await orca.host.call('agents.list', { workspaceId: ws.id })
      return agents.some((a) => a.state === 'working')
    } catch (error) {
      note('error', `agents.list: ${(error as Error).message}`)
      return null
    }
  }

  /** Whether a new chat must wait: another review of the worktree is still with its agent (launched,
   *  its done not yet seen), an agent there is working, or Orca cannot say. */
  async function busy(ws: ListedWorkspace, reviewId: string): Promise<boolean> {
    const launched = (await pendingReviews()).some(
      (r) => r.id !== reviewId && r.path === ws.path && r.launchedAt !== null && !r.resolving
    )
    return launched || (await agentWorking(ws)) !== false
  }

  /** The iterate prompt for a review of `doc`, naming the phase from the document's kind. */
  function iteratePrompt(taskDir: string, doc: string, file: string): string {
    const phase = classify(doc)
    const kind = (phase && phaseById(phase)?.short) || 'document'
    return `/rpi iterate the ${kind} ${taskDir}; apply the review in ${file}`
  }

  /** Posts a marker for the review's comments; false when the server refuses them for good. */
  async function mark(c: Conf, review: PendingReview, marker: 'delivered' | 'resolved'): Promise<boolean> {
    const body = JSON.stringify({ ids: review.ids })
    const res = await call(c, 'POST', `${taskPath(review.taskId)}/comments/${marker}`, body, 'application/json')
    if (res.ok) return true
    if (res.status === 403 || res.status === 404 || res.status === 409) {
      note('error', `review ${review.id}: ${await reason(res)}; dropped`)
      await forgetReview(review)
      return false
    }
    throw new Error(`Could not mark review ${review.id} ${marker}: ${await reason(res)}`)
  }

  /** Writes the review file, then, once no agent in the worktree works, starts the iterate chat,
   *  marks the comments delivered and greys the planet. A busy worktree is tried again next poll. */
  async function deliver(
    c: Conf,
    review: Review,
    record: TaskRecord,
    ws: ListedWorkspace,
    projects: { id: string; name: string; path: string }[]
  ): Promise<void> {
    const key = `${REVIEW_PREFIX}${review.id}`
    let pending = (await orca.storage.get(key)) as PendingReview | null
    if (!pending) {
      const file = `${record.taskDir}/reviews/${review.doc.replace(/\.md$/, '')}-${review.id}.md`
      await mkdir(join(ws.path, record.taskDir, 'reviews'), { recursive: true })
      await writeFile(join(ws.path, file), await reviewText(ws, review, record.taskDir))
      pending = {
        id: review.id,
        taskId: review.taskId,
        path: record.path,
        taskDir: record.taskDir,
        doc: review.doc,
        ids: review.comments.map((comment) => comment.id),
        file,
        launchedAt: null,
        docHash: null,
        delivered: false
      }
      await saveReview(pending)
      note('info', `review ${review.id} written to ${file}`)
    }
    if (pending.launchedAt === null) {
      if (await busy(ws, review.id)) return
      // Record first, so a second poll cannot launch it again.
      pending.docHash = await hashFile(join(ws.path, record.taskDir, review.doc))
      pending.launchedAt = clock.now()
      await saveReview(pending)
      try {
        await launchAgent(orca, ws, iteratePrompt(record.taskDir, review.doc, pending.file))
      } catch (error) {
        pending.launchedAt = null
        await saveReview(pending)
        throw new Error(`Could not start the review of ${review.doc}: ${(error as Error).message}`)
      }
      note('info', `review ${review.id} handed to a new chat in ${ws.path}`)
    }
    if (!pending.delivered) {
      if (!(await mark(c, pending, 'delivered'))) return
      pending.delivered = true
      await saveReview(pending)
      // The planet turns grey while the agent revises.
      await syncTask(c, ws, projectName(ws, projects), record.taskDir)
    }
  }

  /** Starts what the website asked for: each waiting Start request of this machine's open tasks.
   *  The answer is kept until the server takes it, so a launch is never repeated for one request. */
  async function pollStarts(c: Conf): Promise<void> {
    if (!hooks) return
    const res = await call(c, 'GET', '/starts')
    // 404: a server from before Start requests.
    if (res.status === 404) return
    if (!res.ok) throw new Error(`Could not read the start requests: ${await reason(res)}`)
    const starts = (await res.json()) as StartRequest[]
    if (!starts.length) return
    const byId = new Map((await records()).map(({ record }) => [record.id, record]))
    const [{ workspaces }, projects] = await Promise.all([listWorkspaces(), listProjects()])
    for (const start of starts) {
      const record = byId.get(start.taskId)
      if (!record || record.refused) continue
      if (!TASK_ID_PATTERN.test(start.id)) continue
      const key = `${START_PREFIX}${start.id}`
      let answer = (await orca.storage.get(key)) as StartAnswer | null
      if (!answer) {
        const ws = workspaces.find((w) => w.path === record.path)
        if (!ws || !syncable(ws, projects)) continue
        if (!PHASE_ID_PATTERN.test(start.phase)) {
          answer = { state: 'refused', reason: 'not a phase name' }
        } else {
          try {
            const title = await hooks.startPhase(ws, record.taskDir, start.phase)
            answer = { state: 'started', reason: null }
            note('info', `started ${title} in ${ws.path}, as asked on the galaxy`)
          } catch (error) {
            answer = { state: 'refused', reason: (error as Error).message }
            note('info', `start of ${start.phase} in ${ws.path} refused: ${answer.reason}`)
          }
        }
        await orca.storage.set(key, answer)
      }
      const body = JSON.stringify(answer.reason ? { reason: answer.reason } : {})
      const sent = await call(c, 'POST', `${taskPath(start.taskId)}/starts/${encodeURIComponent(start.id)}/${answer.state}`, body, 'application/json')
      // 403/404/409: the server will never take it (task closed, gone, another owner's).
      if (sent.ok || sent.status === 403 || sent.status === 404 || sent.status === 409) await orca.storage.delete(key)
      else throw new Error(`Could not answer the start of ${start.phase}: ${await reason(sent)}`)
    }
  }

  /** Asks the inbox for sent reviews and delivers those of this machine's open tasks. */
  async function pollInbox(c: Conf): Promise<void> {
    await pollStarts(c)
    const res = await call(c, 'GET', '/inbox')
    if (!res.ok) throw new Error(`Could not read the review inbox: ${await reason(res)}`)
    const reviews = (await res.json()) as Review[]
    // A resolved review whose marker did not go through the first time.
    for (const pending of await pendingReviews()) if (pending.resolving) await settleResolved(c, pending)
    if (!reviews.length) return
    const byId = new Map((await records()).map(({ record }) => [record.id, record]))
    const [{ workspaces }, projects] = await Promise.all([listWorkspaces(), listProjects()])
    for (const review of reviews) {
      const record = byId.get(review.taskId)
      // Another machine's task, or one the server refuses: not for this runner.
      if (!record || record.refused || !review.comments.length) continue
      // Both become a file path in the worktree: nothing else than a plain name may reach the disk.
      if (!TASK_ID_PATTERN.test(review.id) || !DOC_NAME_PATTERN.test(review.doc)) {
        note('error', `review ${JSON.stringify(review.id).slice(0, 80)}: bad review id or document name; skipped`)
        continue
      }
      const ws = workspaces.find((w) => w.path === record.path)
      if (!ws || !syncable(ws, projects)) continue
      await deliver(c, review, record, ws, projects)
    }
  }

  async function settleResolved(c: Conf, pending: PendingReview): Promise<void> {
    // Delivered first: a review must never come back from the inbox once settled.
    if (!pending.delivered && !(await mark(c, pending, 'delivered'))) return
    if (await mark(c, pending, 'resolved')) await forgetReview(pending)
  }

  /** An agent finished in `ws`: reviews launched there before are settled. A changed document
   *  resolves the comments once the new version is sent; an unchanged one leaves them delivered. */
  async function onDone(c: Conf, ws: ListedWorkspace, at: number): Promise<void> {
    const settled: PendingReview[] = []
    for (const pending of await pendingReviews()) {
      if (pending.path !== ws.path || pending.launchedAt === null || pending.resolving || at <= pending.launchedAt) continue
      const hash = await hashFile(join(ws.path, pending.taskDir, pending.doc))
      if (hash !== pending.docHash) {
        pending.resolving = true
        await saveReview(pending)
        settled.push(pending)
      } else {
        note('info', `review ${pending.id}: ${pending.doc} did not change; its comments stay delivered`)
        if (pending.delivered || (await mark(c, pending, 'delivered'))) await forgetReview(pending)
      }
    }
    // Sends the revised document and the task, ready again.
    await scanWhere(c, (w) => w.id === ws.id)
    for (const pending of settled) await settleResolved(c, pending)
  }

  /** Starts, stops or restarts to match the settings and the key. */
  function reconcile(force = false): Promise<void> {
    return enqueue(async () => {
      if (disposed) return
      const next = await readConf()
      if (!force && same(next, conf)) return
      halt()
      if (!next) {
        // Said once when it stops, not on every settings change while it is off.
        if (!announced.off) note('info', `not syncing: ${await offReason()}`)
        announced = { off: true, url: null, owner: null }
      }
      if (next) {
        conf = next
        // Connect pressed again with the same server restarts quietly; a new server is news.
        if (announced.url !== next.url) note('info', `syncing to ${next.url}`)
        announced = { off: false, url: next.url, owner: announced.url === next.url ? announced.owner : null }
        try {
          await whoAmI(next)
          await closeMissing(next)
          await scanWhere(next, () => true)
          // Reviews sent while Orca was closed.
          await pollInbox(next)
        } finally {
          if (conf === next) {
            const stopScan = clock.every(SCAN_MS, () => void enqueue(scanAll))
            const stopPoll = clock.every(INBOX_MS, () => void enqueue(pollAll))
            stopTimer = () => {
              stopScan()
              stopPoll()
            }
          }
        }
      }
      await publish()
    })
  }

  async function scanAll(): Promise<void> {
    if (conf) await scanWhere(conf, () => true)
  }

  async function pollAll(): Promise<void> {
    if (conf) await pollInbox(conf)
  }

  function halt(): void {
    stopTimer?.()
    stopTimer = null
    conf = null
  }

  /** Set while `galaxy.connect` saves, which reconciles once itself afterwards. */
  let connecting = false
  const settingsListener = orca.settings.onDidChange(({ key }) => {
    if (connecting) return
    if (key === SETTING_SYNC || key === SETTING_URL) void reconcile()
  })

  orca.panels.handle('galaxy.status', () => status())

  orca.panels.handle('galaxy.connect', async ({ url, key }) => {
    const base = trimSlash(url)
    if (!/^https?:\/\/[^/\s]+/i.test(base)) {
      throw Object.assign(new Error('Enter the server URL, like http://localhost:8787.'), { code: 'invalid_params' })
    }
    connecting = true
    try {
      if (key.trim()) {
        try {
          await orca.secrets.set(SECRET_KEY, key.trim())
        } catch (error) {
          throw Object.assign(new Error(`Could not save the key: ${(error as Error).message}`), { code: 'action_failed' })
        }
      }
      await orca.settings.set(SETTING_URL, base)
    } finally {
      connecting = false
    }
    // A new key or server: learn the owner again, and send every task's state once more.
    await enqueue(async () => {
      await orca.storage.delete(OWNER_KEY)
      for (const { key: k, record } of await records()) {
        if (record.sent) await orca.storage.set(k, { ...record, sent: null })
      }
      lastError = null
    })
    await reconcile(true)
    await self.idle()
    return status()
  })

  const self: GalaxySync = {
    stop() {
      disposed = true
      halt()
      settingsListener.dispose()
      if (current === self) current = null
    },
    onAgentState(workspaceId, state) {
      if (agentState.get(workspaceId) === state) return Promise.resolve()
      agentState.set(workspaceId, state)
      if (!conf) return Promise.resolve()
      return enqueue(async () => {
        const c = conf
        if (c) await scanWhere(c, (w) => w.id === workspaceId)
      })
    },
    onAgentDone(workspaceId, at) {
      agentState.set(workspaceId, 'done')
      doneAt.set(workspaceId, at)
      if (!conf) return Promise.resolve()
      return enqueue(async () => {
        const c = conf
        if (!c) return
        const ws = (await listWorkspaces()).workspaces.find((w) => w.id === workspaceId)
        if (ws) await onDone(c, ws, at)
      })
    },
    onWorkspaceCreated(path) {
      if (!conf) return Promise.resolve()
      return enqueue(async () => {
        if (conf) await scanWhere(conf, (ws) => ws.path === path)
      })
    },
    onWorkspaceChanged(path) {
      // A scan closes the tasks of a workspace switched off and sends those of one switched on.
      return self.onWorkspaceCreated(path)
    },
    onWorkspaceRemoved(path) {
      if (!conf) return Promise.resolve()
      return enqueue(async () => {
        const c = conf
        if (!c) return
        for (const { key, record } of await records()) if (record.path === path) await close(c, key, record)
      })
    },
    async idle() {
      let seen: Promise<void>
      do {
        seen = queue
        await seen
      } while (seen !== queue)
    }
  }
  current = self
  void reconcile()
  return self
}
