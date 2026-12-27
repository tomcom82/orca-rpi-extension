import { describe, expect, it } from 'vitest'
import { PHASES, WORKFLOWS } from '../../../plugin/src/workflows.ts'
import { doneWhen, tables } from '../src/workflows/tables.ts'

const byId = (id: string) => {
  const table = tables().find((t) => t.id === id)
  if (!table) throw new Error(`no table for ${id}`)
  return table
}
const phase = (id: string) => {
  const found = PHASES.find((p) => p.id === id)
  if (!found) throw new Error(`no phase ${id}`)
  return found
}

describe('workflow tables', () => {
  it('has one table per workflow, phases in the workflow order', () => {
    const result = tables()
    expect(result.map((t) => t.id)).toEqual(WORKFLOWS.map((w) => w.id))
    result.forEach((table, i) => {
      expect(table.phases.map((p) => p.id)).toEqual(WORKFLOWS[i]?.phases)
    })
  })

  it('is plain JSON', () => {
    const result = tables()
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  })

  it('gives RPI six phases, auto-advancing after research questions and research', () => {
    const rpi = byId('rpi')
    expect(rpi.phases.map((p) => p.title)).toEqual([
      'Research questions',
      'Research',
      'Design discussion',
      'Structure outline',
      'Implement',
      'Pull request',
    ])
    expect(rpi.phases.filter((p) => p.autoAdvance).map((p) => p.id)).toEqual(['research-questions', 'research'])
    expect(rpi.agents).toBe('Claude, Codex')
    expect(rpi.needsTaskDir).toBe(false)
  })

  it('lists Claude only for EGM, which needs a task directory', () => {
    const egm = byId('egm')
    expect(egm.agents).toBe('Claude')
    expect(egm.needsTaskDir).toBe(true)
    expect(egm.phases.some((p) => p.autoAdvance)).toBe(false)
  })

  it('names an unknown phase rather than skipping it', () => {
    expect(() => tables([{ id: 'x', name: 'X', description: '', phases: ['nope'] }])).toThrow(/nope/)
  })
})

describe('done when', () => {
  it('reads documents by their slug after NN-', () => {
    expect(doneWhen(phase('research-questions'))).toBe('a document named NN-research-questions-….md')
    expect(doneWhen(phase('research'))).toBe('a document named NN-research-….md')
    expect(doneWhen(phase('prd'))).toBe('a document named NN-prd-….md or NN-product-requirements-….md')
  })

  it('reads fixed EGM files, the done file when there is one', () => {
    expect(doneWhen(phase('egm-brainstorm'))).toBe('concepts_brief.md')
    expect(doneWhen(phase('egm-review'))).toBe('consolidated_review_report.md')
  })

  it('reads the design doc for the draft phase', () => {
    expect(doneWhen(phase('egm-draft'))).toBe('docs/designs/<task>.md exists')
  })

  it('reads "once started" for phases without a document', () => {
    expect(doneWhen(phase('implement'))).toMatch(/^once started/)
    expect(doneWhen(phase('pr'))).toBe('once started')
    expect(doneWhen(phase('egm-implement'))).toBe('once started')
  })
})
