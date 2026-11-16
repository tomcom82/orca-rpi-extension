// Workflow definitions, shaped after HumanLayer's skills workflows
// (https://docs.humanlayer.com/guide/skills-workflows) and run with the `rpi` skill: the phases
// each workflow runs, how to spot each phase's document in the task directory, and the prompt
// that starts each phase. Pure data and functions, so the worker and the panel share them and
// tests need no host.

export type PromptContext = {
  /** How the agent invokes a skill: `/` in Claude Code, `$` in Codex. */
  sigil: string
  /** Task directory relative to the workspace, or null for a new task (the skill picks one). */
  taskDir: string | null
  /** The workflow in words for the `rpi` skill, e.g. `PRD then TDD then outline then implement`. */
  flow: string
  /** What the person wants built; only the first phase uses it. */
  task: string
}

export type Phase = {
  id: string
  title: string
  /** How the phase reads inside a flow description (`flow: TDD then outline`). */
  short: string
  /** Matches the slug after `NN-` of the phase's document: `tdd-retries` for `03-tdd-retries.md`. */
  doc?: RegExp
  /** Its result needs no sign-off, so auto-advance may start the phase after it. */
  autoAdvance?: boolean
  prompt(ctx: PromptContext): string
}

export type Workflow = {
  id: string
  name: string
  /** When to choose it, shown under the picker. */
  description: string
  /** Phase ids in order. */
  phases: string[]
}

/** Skill sigil per agent kind; `default` for any other. */
export const SIGIL: Record<string, string> & { default: string } = { default: '/', codex: '$' }

const dirArg = (ctx: PromptContext) => (ctx.taskDir ? ` ${ctx.taskDir}` : '')
const withTask = (ctx: PromptContext) => (ctx.task.trim() ? `\n\n${ctx.task.trim()}` : '')
const rpi = (ctx: PromptContext, step: string) => `${ctx.sigil}rpi ${step}${dirArg(ctx)}`

export const PHASES: readonly Phase[] = [
  {
    id: 'research-questions',
    title: 'Research questions',
    short: 'research questions',
    doc: /^research-questions(-|$)/,
    autoAdvance: true,
    prompt: (ctx) => `${rpi(ctx, 'research questions')}; flow: ${ctx.flow}${withTask(ctx)}`
  },
  {
    id: 'research',
    title: 'Research',
    short: 'research',
    doc: /^research(?!-questions)(-|$)/,
    autoAdvance: true,
    prompt: (ctx) => `${rpi(ctx, 'research')}; flow: ${ctx.flow}`
  },
  {
    id: 'design-discussion',
    title: 'Design discussion',
    short: 'design discussion',
    doc: /^design-discussion(-|$)/,
    prompt: (ctx) => `${rpi(ctx, 'design discussion')}; flow: ${ctx.flow}`
  },
  {
    id: 'prd',
    title: 'PRD',
    short: 'PRD',
    doc: /^(prd|product-requirements)(-|$)/,
    prompt: (ctx) => `${rpi(ctx, 'make a PRD')}; flow: ${ctx.flow}`
  },
  {
    id: 'tdd',
    title: 'TDD',
    short: 'TDD',
    doc: /^(tdd|tech-design)(-|$)/,
    prompt: (ctx) => `${rpi(ctx, 'make a TDD')}; flow: ${ctx.flow}`
  },
  {
    id: 'structure-outline',
    title: 'Structure outline',
    short: 'outline',
    doc: /^(structure-outline|outline)(-|$)/,
    prompt: (ctx) => rpi(ctx, 'make an outline')
  },
  {
    id: 'implement',
    title: 'Implement',
    short: 'implement',
    // Oneshot starts here, so it carries the task.
    prompt: (ctx) => `${rpi(ctx, 'implement')}${withTask(ctx)}`
  },
  {
    id: 'pr',
    title: 'Pull request',
    short: 'PR',
    prompt: (ctx) => `${ctx.sigil}describe-pr`
  }
]

export const WORKFLOWS: readonly Workflow[] = [
  {
    id: 'rpi',
    name: 'RPI',
    description: 'Research, one combined design discussion, then an outline before implementing.',
    phases: ['research-questions', 'research', 'design-discussion', 'structure-outline', 'implement', 'pr']
  },
  {
    id: 'prd',
    name: 'PRD-Oriented',
    description: 'Research, then separate product (PRD) and technical (TDD) designs before the outline.',
    phases: ['research-questions', 'research', 'prd', 'tdd', 'structure-outline', 'implement', 'pr']
  },
  {
    id: 'oneshot',
    name: 'Oneshot',
    description: 'A small change with a clear result: implement from the task, then open the PR.',
    phases: ['implement', 'pr']
  }
]

export function findWorkflow(id: string | undefined): Workflow {
  return WORKFLOWS.find((w) => w.id === id) ?? WORKFLOWS[0]
}

export function phaseById(id: string): Phase | undefined {
  return PHASES.find((p) => p.id === id)
}

/** The workflow in words for the `rpi` skill: the phases after research up to implement. */
export function describeFlow(workflow: Workflow): string {
  const after = workflow.phases.slice(workflow.phases.indexOf('research') + 1).filter((id) => id !== 'pr')
  if (after.length <= 1) return 'research only'
  return after.map((id) => phaseById(id)?.short ?? id).join(' then ')
}

/** The phase a workflow document belongs to, from a name like `03-tdd-retries.md` or
 *  `2026-11-14-research.md`. */
export function classify(fileName: string): string | null {
  const match = /^(?:\d+-)+(.+)\.md$/i.exec(fileName)
  if (!match) return null
  const slug = match[1].toLowerCase()
  return PHASES.find((p) => p.doc?.test(slug))?.id ?? null
}

export type PhaseStatus = 'done' | 'skipped' | 'next' | 'pending'

export type PhaseView = {
  id: string
  title: string
  status: PhaseStatus
  /** Documents of this phase, newest number last. */
  docs: string[]
  /** When this plugin last started the phase. */
  launchedAt?: number
}

/**
 * Where a task stands. A phase is done when its document exists (or, for a phase without one,
 * when it was started); the next phase is the one after the furthest done, so a person who
 * skipped ahead is never sent back. Files that belong to no phase come back in `others`.
 */
export function progress(
  workflow: Workflow,
  files: readonly string[],
  launched: Record<string, number>
): { phases: PhaseView[]; others: string[]; next: string | null } {
  const phases = workflow.phases
  const docs = new Map<string, string[]>()
  const others: string[] = []
  for (const file of [...files].sort()) {
    const id = classify(file)
    if (id) docs.set(id, [...(docs.get(id) ?? []), file])
    else others.push(file)
  }
  const isDone = (id: string) => (phaseById(id)?.doc ? docs.has(id) : launched[id] !== undefined)
  let furthest = -1
  phases.forEach((id, i) => {
    if (isDone(id)) furthest = i
  })
  const next = phases[furthest + 1] ?? null
  return {
    next,
    others,
    phases: phases.map((id, i) => ({
      id,
      title: phaseById(id)?.title ?? id,
      status: isDone(id) ? 'done' : i < furthest ? 'skipped' : id === next ? 'next' : 'pending',
      docs: docs.get(id) ?? [],
      // Left out rather than undefined: answers to the panel must be plain JSON.
      ...(launched[id] !== undefined ? { launchedAt: launched[id] } : {})
    }))
  }
}
