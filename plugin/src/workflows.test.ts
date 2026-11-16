import { assert, test } from 'orca/testing'
import { classify, describeFlow, findWorkflow, phaseById, progress } from './workflows'

const rpi = findWorkflow('rpi')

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

test('offers the HumanLayer workflows, each ending in a pull request', () => {
  assert.deepEqual(
    ['rpi', 'prd', 'oneshot'].map((id) => findWorkflow(id).name),
    ['RPI', 'PRD-Oriented', 'Oneshot']
  )
  assert.deepEqual(findWorkflow('prd').phases.slice(2, 5), ['prd', 'tdd', 'structure-outline'])
  assert.deepEqual(findWorkflow('oneshot').phases, ['implement', 'pr'])
  assert.equal(findWorkflow('unknown').id, 'rpi')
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
