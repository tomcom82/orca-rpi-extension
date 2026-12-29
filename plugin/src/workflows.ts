// Workflow definitions, shaped after HumanLayer's skills workflows
// (https://docs.humanlayer.com/guide/skills-workflows) and run with the `rpi` skill: the phases
// each workflow runs, how to spot each phase's document in the task directory, and the prompt
// that starts each phase. Pure data and functions, so the worker and the panel share them and
// tests need no host.

export type PromptContext = {
  /** How the agent invokes a skill: `/` in Claude Code, `$` in Codex. */
  sigil: string
  /** Task directory relative to where the agent starts, or null for a new task (the skill picks one). */
  taskDir: string | null
  /** The workspace relative to where the agent starts: in a multi-repo task folder the agent starts
   *  at the task root, above the workspace's repository. '' or left out when they are the same. */
  base?: string
  /** The workflow in words for the `rpi` skill, e.g. `PRD then TDD then outline then implement`. */
  flow: string
  /** What the person wants built; only the first phase uses it. */
  task: string
  /** Implement every outline phase in one run, leaving manual checks for the end. */
  allPhases?: boolean
}

/** Added to the implement prompt when its outline phases run back to back. */
export const ALL_PHASES = '; run all phases back to back, leaving manual checks for the final review'

export type Phase = {
  id: string
  title: string
  /** How the phase reads inside a flow description (`flow: TDD then outline`). */
  short: string
  /** Matches the slug after `NN-` of the phase's document: `tdd-retries` for `03-tdd-retries.md`. */
  doc?: RegExp
  /** Whole file names in the task directory that belong to the phase: `concepts_brief.md`. */
  file?: RegExp
  /** Of those, the one that marks the phase done; without it any match does. */
  done?: RegExp
  /** Done when the task's design doc, `docs/designs/<task-slug>.md`, exists. */
  design?: true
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
  /** Agent kinds it runs on; all when left out. */
  agents?: string[]
  /** Its prompts name the task directory, so "New task" creates one before the first launch. */
  needsTaskDir?: true
}

/** Skill sigil per agent kind; `default` for any other. */
export const SIGIL: Record<string, string> & { default: string } = { default: '/', codex: '$' }

const dirArg = (ctx: PromptContext) => (ctx.taskDir ? ` ${ctx.taskDir}` : '')
const withTask = (ctx: PromptContext) => (ctx.task.trim() ? `\n\n${ctx.task.trim()}` : '')
const rpi = (ctx: PromptContext, step: string) => `${ctx.sigil}rpi ${step}${dirArg(ctx)}`

/** Where EGM saves a task's final design: named after the task directory. */
export const designPath = (taskDir: string) => `docs/designs/${taskDir.split('/').pop()}.md`

/** An EGM skill call; the directory line keeps EGM's working files in the task directory. */
const egm = (ctx: PromptContext, skill: string, arg = '') =>
  `${ctx.sigil}egm:egm-${skill}${arg ? ` ${arg}` : ''}` +
  (ctx.taskDir ? `\nEGM artifact directory: ${ctx.taskDir}` : '')
const design = (ctx: PromptContext) =>
  ctx.taskDir ? (ctx.base ? `${ctx.base}/${designPath(ctx.taskDir)}` : designPath(ctx.taskDir)) : ''

/** EGM's review stage reports, by exact name so no stray `report.md` is claimed. */
const EGM_REPORTS = [
  'zoom_out',
  'comprehension',
  'critic',
  'intermediate_zoom_out',
  'implementation_readiness',
  'consolidated_review',
  'goldfish_review'
]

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
    prompt: (ctx) => `${rpi(ctx, 'implement')}${ctx.allPhases ? ALL_PHASES : ''}${withTask(ctx)}`
  },
  {
    id: 'pr',
    title: 'Pull request',
    short: 'PR',
    prompt: (ctx) => `${ctx.sigil}describe-pr`
  },
  // EGM (https://github.com/google/elephant-goldfish-model): every phase ends with a sign-off.
  {
    id: 'egm-brainstorm',
    title: 'Brainstorm',
    short: 'brainstorm',
    file: /^concepts_brief\.md$/,
    prompt: (ctx) => `${egm(ctx, 'brainstorm')}${withTask(ctx)}`
  },
  {
    id: 'egm-draft',
    title: 'Draft design',
    short: 'draft',
    file: /^design_draft\.md$/,
    design: true,
    prompt: (ctx) =>
      egm(ctx, 'draft', ctx.taskDir ? `${ctx.taskDir}/concepts_brief.md` : '') +
      (ctx.taskDir ? `\nSave the final design as ${design(ctx)}.` : '')
  },
  {
    id: 'egm-review',
    title: 'Goldfish review',
    short: 'review',
    file: new RegExp(`^(${EGM_REPORTS.join('|')})_report\\.md$`),
    done: /^consolidated_review_report\.md$/,
    prompt: (ctx) => `${egm(ctx, 'review', design(ctx))}\nStep: uninterrupted. No additional GoldfishContext.`
  },
  {
    id: 'egm-implement',
    title: 'Implement',
    short: 'implement',
    prompt: (ctx) =>
      `Implement ${design(ctx) || 'the design'} following its Detailed Implementation Plan; touch only its Target Files.`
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
  },
  {
    id: 'egm',
    name: 'EGM',
    description:
      'Elephant-Goldfish Model: brainstorm, draft a design doc, review it with fresh agents, then implement its plan.',
    phases: ['egm-brainstorm', 'egm-draft', 'egm-review', 'egm-implement', 'pr'],
    // EGM documents no command form for Codex.
    agents: ['claude'],
    needsTaskDir: true
  }
]

/** Task directory name for a new task: the branch, or on main the task's first words. */
export function taskSlug(branch: string, task: string): string {
  if (branch && branch !== 'main' && branch !== 'master') return branch.replaceAll('/', '-')
  const words = task.trim().toLowerCase().split(/\s+/).slice(0, 5).join(' ')
  return words
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
}

/** The workflows offered to an agent kind. */
export function workflowsFor(agent: string): Workflow[] {
  return WORKFLOWS.filter((w) => !w.agents || w.agents.includes(agent))
}

/** The workflow with `id`, among those offered to `agent` when given; else the default. */
export function findWorkflow(id: string | undefined, agent?: string): Workflow {
  const offered = agent === undefined ? WORKFLOWS : workflowsFor(agent)
  return offered.find((w) => w.id === id) ?? WORKFLOWS[0]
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

/** The phase a workflow document belongs to, from a fixed name like `concepts_brief.md` or a
 *  numbered one like `03-tdd-retries.md` or `2026-11-14-research.md`. */
export function classify(fileName: string): string | null {
  const fixed = PHASES.find((p) => p.file?.test(fileName))
  if (fixed) return fixed.id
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
 * skipped ahead is never sent back. Files that belong to no phase of this workflow come back in
 * `others`. `design` is the task's design doc relative to the workspace, when it exists; it
 * joins the docs of the workflow's `design` phase.
 */
export function progress(
  workflow: Workflow,
  files: readonly string[],
  launched: Record<string, number>,
  design: string | null = null
): { phases: PhaseView[]; others: string[]; next: string | null } {
  const phases = workflow.phases
  const docs = new Map<string, string[]>()
  const others: string[] = []
  for (const file of [...files].sort()) {
    const id = classify(file)
    if (id && phases.includes(id)) docs.set(id, [...(docs.get(id) ?? []), file])
    else others.push(file)
  }
  const designPhase = phases.find((id) => phaseById(id)?.design)
  if (design && designPhase) docs.set(designPhase, [...(docs.get(designPhase) ?? []), design])
  const isDone = (id: string) => {
    const phase = phaseById(id)
    if (phase?.design) return design !== null
    if (phase?.done) return (docs.get(id) ?? []).some((f) => phase.done!.test(f))
    if (phase?.doc || phase?.file) return docs.has(id)
    return launched[id] !== undefined
  }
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

/** Where a task stands, as `progress` answers it. */
export type Progress = ReturnType<typeof progress>

/** How long a document must stay unchanged to count as finished without a `done` event. */
export const QUIET_MS = 30_000

/**
 * The phase whose result waits for review, or null. That is the furthest done phase when it needs
 * a sign-off (no auto-advance), its document is finished, meaning the agent reported done after its
 * last change (`newestDoc`) or it has been unchanged for QUIET_MS, and nothing was started since:
 * neither the next phase nor an iterate run (`startedSince`).
 */
/** Every `## Phase N` heading of a structure outline is marked `## ✅ Phase N`, as the rpi skill
 *  does once a phase's checks are confirmed. An outline without phase headings is not finished. */
export function outlineFinished(text: string): boolean {
  const headings = [...text.matchAll(/^##\s+(✅\s*)?Phase\s+\d+\b/gmu)]
  return headings.length > 0 && headings.every((m) => m[1] !== undefined)
}

export function readyPhase(
  wf: Workflow,
  status: Progress,
  agentDoneAt: number | null,
  newestDoc: number | null,
  now: number,
  startedSince: boolean
): string | null {
  if (startedSince || newestDoc === null) return null
  const done = status.phases.filter((p) => p.status === 'done' && wf.phases.includes(p.id))
  const furthest = done[done.length - 1]
  if (!furthest || phaseById(furthest.id)?.autoAdvance) return null
  const finished = (agentDoneAt ?? -Infinity) >= newestDoc || now - newestDoc >= QUIET_MS
  return finished ? furthest.id : null
}
