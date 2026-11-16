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
}

/** What the panel may change; fields left out keep their value. */
export type RunnerConfig = {
  workflowId?: string
  /** Merged into the saved per-phase switches. */
  autoAdvance?: Record<string, boolean>
  /** null picks a new task. */
  taskDir?: string | null
  task?: string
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
  }
  interface PluginPanelEvents {
    /** Posted to every open panel when the state may have changed. */
    'runner.changed': RunnerState
  }
}
