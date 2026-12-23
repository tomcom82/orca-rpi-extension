import { assert, test } from 'orca/testing'
import {
  classify,
  describeFlow,
  designPath,
  findWorkflow,
  outlineFinished,
  phaseById,
  progress,
  QUIET_MS,
  readyPhase,
  taskSlug,
  workflowsFor
} from './workflows'

const rpi = findWorkflow('rpi')
const egm = findWorkflow('egm')

test('classifies workflow documents by their name', () => {
  assert.equal(classify('01-request-retries.md'), null)
  assert.equal(classify('02-research-questions-retries.md'), 'research-questions')
  assert.equal(classify('03-research-retries.md'), 'research')
  assert.equal(classify('04-design-discussion-retries.md'), 'design-discussion')
  assert.equal(classify('04-product-requirements.md'), 'prd')
  assert.equal(classify('05-tech-design-queue.md'), 'tdd')
  assert.equal(classify('06-structure-outline-x.md'), 'structure-outline')
  assert.equal(classify('2026-11-14-structure-outline.md'), 'structure-outline')
  assert.equal(classify('notes.md'), null)
  assert.equal(classify('03-research-retries.png'), null)
})

test('classifies EGM files by their whole name', () => {
  assert.equal(classify('concepts_brief.md'), 'egm-brainstorm')
  assert.equal(classify('design_draft.md'), 'egm-draft')
  assert.equal(classify('critic_report.md'), 'egm-review')
  assert.equal(classify('consolidated_review_report.md'), 'egm-review')
  assert.equal(classify('report.md'), null)
  assert.equal(classify('old_concepts_brief.md'), null)
})

test('offers the HumanLayer workflows, each ending in a pull request', () => {
  assert.deepEqual(
    ['rpi', 'prd', 'oneshot'].map((id) => findWorkflow(id).name),
    ['RPI', 'PRD-Oriented', 'Oneshot']
  )
  assert.deepEqual(findWorkflow('prd').phases.slice(2, 5), ['prd', 'tdd', 'structure-outline'])
  assert.deepEqual(findWorkflow('oneshot').phases, ['implement', 'pr'])
  assert.equal(findWorkflow('unknown').id, 'rpi')
})

test('names a new task directory after the branch, or on main after the task', () => {
  assert.equal(taskSlug('feature/egm', 'anything'), 'feature-egm')
  assert.equal(taskSlug('main', 'Add EGM to the runner panel now please'), 'add-egm-to-the-runner')
  assert.equal(taskSlug('master', '  Fix: the typo! '), 'fix-the-typo')
  assert.equal(taskSlug('', 'Rework supercalifragilisticexpialidocious authentication flows'), 'rework-supercalifragilisticexpialidociou')
  assert.equal(taskSlug('main', ''), '')
})

test('EGM is offered only to Claude Code', () => {
  assert.equal(findWorkflow('egm', 'codex').id, 'rpi')
  assert.equal(findWorkflow('egm', 'claude').id, 'egm')
  assert.equal(findWorkflow('prd', 'codex').id, 'prd')
  assert.deepEqual(workflowsFor('codex').map((w) => w.id), ['rpi', 'prd', 'oneshot'])
  assert.deepEqual(workflowsFor('claude').map((w) => w.id), ['rpi', 'prd', 'oneshot', 'egm'])
})

test('the next phase follows the furthest done one', () => {
  const prd = findWorkflow('prd')
  assert.equal(progress(prd, [], {}).next, 'research-questions')

  const started = progress(prd, ['01-research-questions-a.md', '02-research-a.md'], {})
  assert.equal(started.next, 'prd')
  assert.deepEqual(
    started.phases.map((p) => p.status),
    ['done', 'done', 'next', 'pending', 'pending', 'pending', 'pending']
  )

  // Jumped straight to an outline: PRD and TDD show as skipped, implement is next.
  const skipped = progress(prd, ['01-research-a.md', '02-structure-outline-a.md'], {})
  assert.equal(skipped.next, 'implement')
  assert.equal(skipped.phases[2].status, 'skipped')

  // Implement and PR write no numbered document; starting them finishes the workflow.
  const outlined = ['02-research-a.md', '03-structure-outline-a.md']
  assert.equal(progress(rpi, outlined, { implement: 1 }).next, 'pr')
  assert.equal(progress(rpi, outlined, { implement: 1, pr: 2 }).next, null)
})

test('files that match no phase come back as others', () => {
  const status = progress(rpi, ['notes.md', '02-research-a.md', '01-request-a.md', 'a.png'], {})
  assert.deepEqual(status.others, ['01-request-a.md', 'a.png', 'notes.md'])
  assert.deepEqual(
    status.phases.flatMap((p) => p.docs),
    ['02-research-a.md']
  )
})

test('files of phases outside the workflow come back as others', () => {
  assert.deepEqual(progress(rpi, ['concepts_brief.md'], {}).others, ['concepts_brief.md'])
  assert.deepEqual(progress(egm, ['02-research-a.md'], {}).others, ['02-research-a.md'])
})

test('EGM phases are done by fixed file names and the design doc', () => {
  assert.deepEqual(egm.phases, ['egm-brainstorm', 'egm-draft', 'egm-review', 'egm-implement', 'pr'])
  assert.equal(progress(egm, [], {}).next, 'egm-brainstorm')
  assert.equal(progress(egm, ['concepts_brief.md'], {}).next, 'egm-draft')

  // The draft file is rewritten per section; only the saved design finishes the phase.
  const drafting = progress(egm, ['concepts_brief.md', 'design_draft.md'], {})
  assert.equal(drafting.next, 'egm-draft')
  assert.deepEqual(drafting.phases[1].docs, ['design_draft.md'])

  const design = 'docs/designs/x.md'
  const drafted = progress(egm, ['concepts_brief.md', 'design_draft.md'], {}, design)
  assert.equal(drafted.phases[1].status, 'done')
  assert.deepEqual(drafted.phases[1].docs, ['design_draft.md', design])
  assert.equal(drafted.next, 'egm-review')

  // Stage reports show on the review card; the consolidated report finishes it.
  const reviewing = progress(egm, ['concepts_brief.md', 'critic_report.md'], {}, design)
  assert.equal(reviewing.next, 'egm-review')
  assert.deepEqual(reviewing.phases[2].docs, ['critic_report.md'])
  const reviewed = progress(egm, ['critic_report.md', 'consolidated_review_report.md'], {}, design)
  assert.equal(reviewed.phases[2].status, 'done')
  assert.equal(reviewed.next, 'egm-implement')
  assert.equal(progress(egm, [], { 'egm-implement': 1 }, design).next, 'pr')
})

test('a design doc counts only for a workflow with a design phase', () => {
  const status = progress(rpi, [], {}, 'docs/designs/x.md')
  assert.deepEqual(
    status.phases.flatMap((p) => p.docs),
    []
  )
  assert.equal(status.next, 'research-questions')
})

test('describes a workflow the way the rpi skill expects', () => {
  assert.equal(describeFlow(rpi), 'design discussion then outline then implement')
  assert.equal(describeFlow(findWorkflow('prd')), 'PRD then TDD then outline then implement')
})

test('prompts name the task directory and flow; the PR step runs describe-pr', () => {
  const ctx = { sigil: '/', taskDir: '.agents/artifacts/x', flow: 'TDD then implement', task: '' }
  assert.equal(phaseById('research')!.prompt(ctx), '/rpi research .agents/artifacts/x; flow: TDD then implement')
  assert.equal(phaseById('structure-outline')!.prompt(ctx), '/rpi make an outline .agents/artifacts/x')
  assert.equal(phaseById('implement')!.prompt(ctx), '/rpi implement .agents/artifacts/x')
  assert.equal(phaseById('pr')!.prompt({ ...ctx, sigil: '$' }), '$describe-pr')
  assert.equal(
    phaseById('research-questions')!.prompt({ ...ctx, taskDir: null, task: '  Add retries  ' }),
    '/rpi research questions; flow: TDD then implement\n\nAdd retries'
  )
  assert.equal(
    phaseById('implement')!.prompt({ ...ctx, taskDir: null, task: 'Fix the typo' }),
    '/rpi implement\n\nFix the typo'
  )
})

test('EGM prompts pin its files to the task directory and name the design doc', () => {
  const ctx = { sigil: '/', taskDir: '.agents/artifacts/egm-workflow', flow: 'ignored', task: '' }
  assert.equal(designPath(ctx.taskDir), 'docs/designs/egm-workflow.md')
  assert.equal(
    phaseById('egm-brainstorm')!.prompt({ ...ctx, task: ' Add EGM ' }),
    '/egm:egm-brainstorm\nEGM artifact directory: .agents/artifacts/egm-workflow\n\nAdd EGM'
  )
  assert.equal(
    phaseById('egm-draft')!.prompt(ctx),
    '/egm:egm-draft .agents/artifacts/egm-workflow/concepts_brief.md\n' +
      'EGM artifact directory: .agents/artifacts/egm-workflow\n' +
      'Save the final design as docs/designs/egm-workflow.md.'
  )
  assert.equal(
    phaseById('egm-review')!.prompt(ctx),
    '/egm:egm-review docs/designs/egm-workflow.md\n' +
      'EGM artifact directory: .agents/artifacts/egm-workflow\n' +
      'Step: uninterrupted. No additional GoldfishContext.'
  )
  assert.equal(
    phaseById('egm-implement')!.prompt(ctx),
    'Implement docs/designs/egm-workflow.md following its Detailed Implementation Plan; touch only its Target Files.'
  )
})

test('a phase that needs sign-off is ready once its agent is done', () => {
  const prd = findWorkflow('prd')
  const status = progress(prd, ['02-research-a.md', '04-prd-a.md'], {})
  // Agent done after the PRD's last change.
  assert.equal(readyPhase(prd, status, 2_000, 1_000, 3_000, false), 'prd')
  // No done event yet, and the PRD changed a moment ago.
  assert.equal(readyPhase(prd, status, null, 1_000, 3_000, false), null)
})

test('research advances on its own, so it is never ready', () => {
  const prd = findWorkflow('prd')
  const status = progress(prd, ['01-research-questions-a.md', '02-research-a.md'], {})
  assert.equal(readyPhase(prd, status, 2_000, 1_000, 1_000 + QUIET_MS, false), null)
})

test('an edit after the done event waits until the document is quiet', () => {
  const prd = findWorkflow('prd')
  const status = progress(prd, ['02-research-a.md', '04-prd-a.md'], {})
  assert.equal(readyPhase(prd, status, 1_000, 2_000, 2_000 + QUIET_MS - 1, false), null)
  assert.equal(readyPhase(prd, status, 1_000, 2_000, 2_000 + QUIET_MS, false), 'prd')
})

test('a started next phase or iterate run clears ready', () => {
  const prd = findWorkflow('prd')
  const status = progress(prd, ['02-research-a.md', '04-prd-a.md'], {})
  assert.equal(readyPhase(prd, status, 2_000, 1_000, 3_000, true), null)
  // Nothing written yet: nothing to review.
  assert.equal(readyPhase(prd, progress(prd, [], {}), 2_000, null, 3_000, false), null)
})

test('an outline is finished once every phase heading carries ✅', () => {
  const outline = (...headings: string[]) => `# Outline\n\n## Overview\n\n${headings.map((h) => `${h}\n\nSteps.\n`).join('\n')}`
  assert.equal(outlineFinished(outline('## ✅ Phase 1: Server', '## ✅ Phase 2: Website')), true)
  assert.equal(outlineFinished(outline('##  ✅  Phase 1: Server')), true)
  // One phase still waits for its manual checks.
  assert.equal(outlineFinished(outline('## ✅ Phase 1: Server', '## Phase 2: Website')), false)
  // No phases at all, or a ✅ only in a lower heading or the text, is not finished.
  assert.equal(outlineFinished('# Outline\n\nNothing yet.\n'), false)
  assert.equal(outlineFinished(outline('## Phase 1: Server', '### ✅ Phase 1 checks')), false)
})
