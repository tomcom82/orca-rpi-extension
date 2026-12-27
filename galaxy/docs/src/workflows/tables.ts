// The workflow tables on the Workflows page, built from RPI Runner's own definitions so they cannot
// drift from the plugin. Pure, and the result is plain JSON, as a VitePress data loader must return.
import { PHASES, WORKFLOWS, type Phase, type Workflow } from '../../../../plugin/src/workflows.ts'

export type PhaseRow = { id: string; title: string; autoAdvance: boolean; doneWhen: string }

export type WorkflowTable = {
  id: string
  name: string
  description: string
  /** The agents it runs on, in words: `Claude` or `Claude, Codex`. */
  agents: string
  needsTaskDir: boolean
  phases: PhaseRow[]
}

/** Every agent kind RPI Runner launches; a workflow without `agents` runs on all of them. */
const AGENTS: Record<string, string> = { claude: 'Claude', codex: 'Codex' }

export function tables(workflows: readonly Workflow[] = WORKFLOWS, phases: readonly Phase[] = PHASES): WorkflowTable[] {
  return workflows.map((workflow) => ({
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    agents: (workflow.agents ?? Object.keys(AGENTS)).map((kind) => AGENTS[kind] ?? kind).join(', '),
    needsTaskDir: workflow.needsTaskDir === true,
    phases: workflow.phases.map((id) => {
      const phase = phases.find((p) => p.id === id)
      if (!phase) throw new Error(`workflow ${workflow.id} names unknown phase ${id}`)
      return { id, title: phase.title, autoAdvance: phase.autoAdvance === true, doneWhen: doneWhen(phase) }
    }),
  }))
}

/** When the plugin counts the phase done, in the order `progress` in workflows.ts checks it. */
export function doneWhen(phase: Phase): string {
  if (phase.design) return 'docs/designs/<task>.md exists'
  const file = phase.done ?? phase.file
  if (file) return plainName(file)
  if (phase.doc) return `a document named ${slugs(phase.doc).map((slug) => `NN-${slug}….md`).join(' or ')}`
  // The implement phase also counts as done once the outline's phases are all marked ✅.
  if (phase.id === 'implement') return 'once started, or when the outline phases are all ✅'
  return 'once started'
}

/** `^concepts_brief\.md$` → `concepts_brief.md`. */
function plainName(pattern: RegExp): string {
  return pattern.source.replace(/^\^/, '').replace(/\$$/, '').replace(/\\(.)/g, '$1')
}

/** The slugs a `doc` pattern accepts: `^(prd|product-requirements)(-|$)` → `prd-`, `product-requirements-`. */
function slugs(pattern: RegExp): string[] {
  const core = pattern.source
    .replace(/^\^/, '')
    .replace(/\(-\|\$\)$/, '')
    .replace(/\(\?![^)]*\)/g, '')
  const alternatives = /^\((.*)\)$/.exec(core)?.[1]?.split('|') ?? [core]
  return alternatives.map((slug) => `${slug}-`)
}
