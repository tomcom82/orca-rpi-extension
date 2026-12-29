// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { PhaseView } from './workflows'

/** What the panel draws for the focused workspace. */
export type RunnerState = {
  /** The focused workspace, or null when none is focused. */
  workspace: { name: string; path: string } | null
  workflows: { id: string; name: string; description: string }[]
  workflowId: string
  /** Per phase of the workflow that may advance on its own: whether it does. */
  autoAdvance: Record<string, boolean>
  /** Implement runs every outline phase back to back; left out when the workflow has no outline. */
  allPhases?: boolean
  /** Task directories under `.agents/artifacts` and `.humanlayer/tasks`, relative to the
   *  workspace, newest first. */
  taskDirs: string[]
  /** The task directory in use; null for a new task. */
  taskDir: string | null
  /** The task description kept for the first phase. */
  task: string
  phases: PhaseView[]
  /** Task-directory files that belong to no phase, sorted. */
  others: string[]
  next: {
    phase: string
    title: string
    prompt: string
    /** The phase needs a task description before it can start. */
    needsTask: boolean
  } | null
  /** This workspace syncs to the galaxy while "Sync to galaxy server" is on; on unless switched off. */
  galaxy: boolean
}

/** What the panel may change; fields left out keep their value. */
export type RunnerConfig = {
  workflowId?: string
  /** Merged into the saved per-phase switches. */
  autoAdvance?: Record<string, boolean>
  allPhases?: boolean
  /** null picks a new task. */
  taskDir?: string | null
  task?: string
  /** false takes this workspace off the galaxy (its tasks close there); true puts it back. */
  galaxy?: boolean
}

/** Where the galaxy sync stands, for the Galaxy tab. */
export type GalaxyStatus = {
  /** Syncing: the switch is on and both the URL and the key are set. */
  enabled: boolean
  /** "Sync to galaxy server" in the plugin settings. */
  switchedOn: boolean
  /** A key is saved; the key itself never leaves the worker. */
  hasKey: boolean
  url: string
  /** The key's name, as the server last answered it. */
  owner: string | null
  /** The last failure talking to the server; null once a round succeeds. */
  error: string | null
  /** Recent sync events, newest first; kept in the worker's memory only. */
  log: GalaxyLogEntry[]
}

export type GalaxyLogEntry = {
  /** When it last happened, in ms. */
  at: number
  level: 'error' | 'info'
  message: string
  /** How often it happened in a row; a failing scan repeats every 15 s. */
  count: number
}

declare module 'orca' {
  interface PluginRequests {
    /** Where the focused workspace's task stands. */
    'runner.state': { output: RunnerState }
    /** Changes the focused workspace's settings and answers the new state. */
    'runner.configure': { input: RunnerConfig; output: RunnerState }
    /** Starts the next phase in a new agent chat. */
    'runner.start': { input: { task?: string }; output: { started: string; state: RunnerState } }
    /** Opens a file of the current task directory in an Orca tab. */
    'runner.open': { input: { file: string }; output: null }
    /** Where the galaxy sync stands. */
    'galaxy.status': { output: GalaxyStatus }
    /** Saves the server URL and, when not empty, the API key, then syncs once if switched on. */
    'galaxy.connect': { input: { url: string; key: string }; output: GalaxyStatus }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel when the state may have changed. */
    'runner.changed': RunnerState
    /** Posted when the galaxy sync's status changes. */
    'galaxy.changed': GalaxyStatus
  }
}
