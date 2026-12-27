import type { TaskView } from '@protocol'
import { person } from '../src/people'
import { me } from '../src/session'
import { closing, dying, flybyRings, forgetComments, fps, online, showFps, tasks, view } from '../src/state'
import { toasts } from '../src/toasts'

export const NOW = Date.parse('2026-12-21T12:00:00Z')

export function task(id: string, over: Partial<TaskView> = {}): TaskView {
  return {
    id,
    project: 'orca-rpi-extension',
    worktree: `wt-${id}`,
    branch: null,
    taskDir: `.agents/artifacts/task-${id}`,
    workflow: 'prd',
    phase: 'research',
    ready: false,
    result: null,
    docs: [],
    owner: 'tom',
    createdAt: '2026-12-20T10:00:00.000Z',
    closedAt: null,
    ...over,
  }
}

export function reset(): void {
  tasks.value = new Map()
  view.value = { mode: 'galaxy' }
  closing.value = new Map()
  dying.value = new Set()
  toasts.value = []
  person.value = null
  online.value = []
  fps.value = null
  showFps.value = false
  flybyRings.value = false
  // Signed in, so <App> renders the galaxy rather than the login card.
  me.value = 'tom'
  forgetComments()
}
