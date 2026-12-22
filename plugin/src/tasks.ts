// Task directories and agent launches, shared by the worker's runner and anything else that reads a
// workspace's tasks. Nothing here holds state: what needs the host takes it as a parameter.
import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'
import { access, readdir, readFile, stat } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { classify, outlineFinished } from './workflows'

/** Where task directories live: the `rpi` skill's, then older HumanLayer tasks. */
export const ROOTS = ['.agents/artifacts', '.humanlayer/tasks']

export type Workspace = { id: string; name: string; path: string; branch: string | null }

/** A task directory relative to the workspace, and when it last changed. */
export type TaskDir = { dir: string; mtime: number }

/** Runs the `orca` CLI (or another program, in `cwd` when given) and answers its stdout; tests
 *  replace it. */
export const cli = {
  run(file: string, args: string[], cwd?: string, timeoutMs = 60_000): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(file, args, { timeout: timeoutMs, cwd }, (error, stdout, stderr) => {
        // The CLI prints its JSON error on stdout and exits non-zero; let the caller read it.
        if (error && !stdout) reject(Object.assign(new Error(stderr.trim() || error.message), { code: error.code }))
        else resolve(stdout)
      })
    })
  }
}

/** The OS and home directory; tests replace them. */
export const system = { platform, homedir }

/** Time and timers; tests replace them. */
export const clock = {
  now: () => Date.now(),
  every(ms: number, fn: () => void): () => void {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  }
}

/** The storage key of the runner's per-workspace settings (workflow, launches, last `done`). */
export const configKey = (ws: { path: string }) => `workspace:${ws.path}`

/** Where Orca installs its CLI, in lookup order. */
function candidatesFor(os: string, home: string): string[] {
  if (os === 'linux') {
    return [
      join(home, '.local/bin/orca-ide'),
      ...['/opt/Orca', '/opt/orca-ide', '/opt/orca'].map((root) => `${root}/resources/bin/orca-ide`)
    ]
  }
  return ['/Applications/Orca.app/Contents/Resources/bin/orca', '/opt/homebrew/bin/orca', '/usr/local/bin/orca']
}

const SET_PATH = 'Set "orca CLI path" in the plugin settings.'

/** The CLI's JSON reply, or a failed one naming `file` when it printed something else. */
function parseReply(file: string, stdout: string): { ok?: boolean; error?: { message?: string } } {
  try {
    return JSON.parse(stdout)
  } catch {
    const first = stdout.trim().split('\n')[0].slice(0, 80)
    const quote = first ? ` ("${first}")` : ''
    const message = `${file} did not answer like the Orca CLI${quote}. ${SET_PATH}`
    return { ok: false, error: { message } }
  }
}

/** Marks the root of an Orca multi-repo task folder, which holds one checkout per repository. */
const TASK_FOLDER_MARKER = '.orca-task-folder.json'

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/**
 * The root of the Orca multi-repo task folder holding `path`, or `path` itself outside one. In a
 * task folder Orca lists one repository as the workspace, but agents start at the task root. Orca
 * checks each repository out directly below that root, so only `path` and its parent are checked:
 * a stray marker further up does not turn a plain repository into a task folder.
 */
export async function taskRoot(path: string): Promise<string> {
  for (const dir of [path, dirname(path)]) {
    if (await exists(join(dir, TASK_FOLDER_MARKER))) return dir
  }
  return path
}

/** `path` as seen from `from`, with `/` separators; '' when they are the same folder. */
export const relativePosix = (from: string, path: string) => relative(from, path).split('\\').join('/')

/** The roots task directories live under, relative to the workspace: its own first, then in a
 *  multi-repo task folder the task root's (`../.agents/artifacts`, …). */
export async function taskRoots(ws: Workspace): Promise<string[]> {
  const up = relativePosix(ws.path, await taskRoot(ws.path))
  return up ? [...ROOTS, ...ROOTS.map((root) => `${up}/${root}`)] : ROOTS
}

/** Task directories under every root, newest first, relative to the workspace. In a multi-repo
 *  task folder that includes the task root's (`../.agents/artifacts/…`), where the skill saves
 *  when no prompt names a directory; Orca cannot open those, so new tasks go in the workspace. */
export async function taskDirs(ws: Workspace, roots: string[]): Promise<TaskDir[]> {
  const found = await Promise.all(
    roots.map(async (root) => {
      try {
        const entries = await readdir(join(ws.path, root), { withFileTypes: true })
        return await Promise.all(
          entries
            .filter((e) => e.isDirectory())
            .map(async (e) => ({
              dir: `${root}/${e.name}`,
              mtime: (await stat(join(ws.path, root, e.name))).mtimeMs
            }))
        )
      } catch {
        return []
      }
    })
  )
  return found.flat().sort((a, b) => b.mtime - a.mtime)
}

/** The file names directly in the task directory; none without one. */
export async function documents(ws: Workspace, taskDir: string | null): Promise<string[]> {
  if (!taskDir) return []
  try {
    const entries = await readdir(join(ws.path, taskDir), { withFileTypes: true })
    return entries.filter((e) => e.isFile()).map((e) => e.name)
  } catch {
    return []
  }
}

/** The launch times `progress` gets, with Implement counted as started once the task's structure
 *  outline marks every phase ✅: implementing outside RPI Runner, as in a chat running the rpi
 *  skill, leaves no document and no launch of its own. Saved launches are not changed. */
export async function withOutlineDone(
  ws: Pick<Workspace, 'path'>,
  taskDir: string | null,
  files: readonly string[],
  launched: Record<string, number>
): Promise<Record<string, number>> {
  if (!taskDir || launched.implement !== undefined) return launched
  for (const file of files.filter((f) => classify(f) === 'structure-outline').sort().reverse()) {
    try {
      const path = join(ws.path, taskDir, file)
      if (outlineFinished(await readFile(path, 'utf8'))) {
        return { ...launched, implement: (await stat(path)).mtimeMs }
      }
    } catch {
      // Gone or unreadable: not finished.
    }
  }
  return launched
}

/** The agent kind the plugin settings pick. */
export async function agentKind(orca: OrcaWorkerApi): Promise<string> {
  const value = await orca.settings.get('agent')
  return typeof value === 'string' && value ? value : 'claude'
}

/** The `orca` CLI: the configured path, else the first installed one. */
export async function orcaPath(orca: OrcaWorkerApi): Promise<string> {
  const configured = await orca.settings.get('orcaPath')
  if (typeof configured === 'string' && configured.trim()) return configured.trim()
  const os = system.platform()
  for (const candidate of candidatesFor(os, system.homedir())) if (await exists(candidate)) return candidate
  // On Linux, bare `orca` is usually the GNOME screen reader.
  return os === 'linux' ? 'orca-ide' : 'orca'
}

/** Starts an agent in `ws` with `prompt` through `orca agent launch`, as the plugin settings say.
 *  Throws with the CLI's message when it did not start. */
export async function launchAgent(orca: OrcaWorkerApi, ws: Workspace, prompt: string): Promise<void> {
  const surface = (await orca.settings.get('surface')) === 'terminal' ? 'terminal' : 'chat'
  const args = ['agent', 'launch', '--agent', await agentKind(orca), '--worktree', `path:${ws.path}`]
  args.push('--prompt', prompt, '--surface', surface, '--json')
  if ((await orca.settings.get('focus')) !== false) args.push('--focus')

  const file = await orcaPath(orca)
  let answer: { ok?: boolean; error?: { message?: string } }
  try {
    answer = parseReply(file, await cli.run(file, args))
  } catch (error) {
    const { message, code } = error as Error & { code?: unknown }
    const missing = `${file} was not found. ${SET_PATH}`
    answer = { ok: false, error: { message: code === 'ENOENT' ? missing : message } }
  }
  if (!answer.ok) throw new Error(answer.error?.message ?? 'unknown error')
}
