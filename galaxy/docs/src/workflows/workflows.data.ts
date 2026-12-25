// VitePress data loader: the workflow tables, computed at build time from plugin/src/workflows.ts.
import { defineLoader } from 'vitepress'
import { tables, type WorkflowTable } from './tables.ts'

declare const data: WorkflowTable[]
export { data }

export default defineLoader({
  load: () => tables(),
})
