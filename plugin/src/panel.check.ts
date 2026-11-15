// `orca plugin check` renders the panel once per scenario, each with the worker on a fresh host.
import { defineCheck } from 'orca/testing'

export default defineCheck({
  noWorkspace: {},
  newTask: {
    results: {
      'workspace.readContext': { branch: 'main', displayName: 'main', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'main', path: '/nonexistent/rpi-runner-check', branch: 'main', hostId: 'local' }],
        truncated: false
      }
    }
  }
})
