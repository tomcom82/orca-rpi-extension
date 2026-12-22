import { render, type ComponentChild } from 'preact'
import { afterEach, describe, expect, it } from 'vitest'
import { PhasePie } from '../src/ui/PhasePie'
import { NOW, task } from './fixtures'

let root: HTMLElement

function mount(node: ComponentChild): HTMLElement {
  root = document.createElement('div')
  document.body.appendChild(root)
  render(node, root)
  return root
}

afterEach(() => {
  render(null, root)
  root.remove()
})

const states = (el: HTMLElement) =>
  [...el.querySelectorAll('path.slice')].map((p) => [p.getAttribute('data-phase'), p.getAttribute('data-state')])

describe('PhasePie', () => {
  it('fills written phases, marks the ready one and leaves missing phases empty', () => {
    const el = mount(
      <PhasePie
        now={NOW}
        task={task('a', { phase: 'tdd', ready: true, docs: ['03-research-x.md', '04-prd-x.md', '05-tdd-x.md'] })}
      />,
    )
    expect(states(el)).toEqual([
      ['research-questions', 'written'],
      ['research', 'written'],
      ['prd', 'written'],
      ['tdd', 'ready'],
      ['structure-outline', 'missing'],
      ['implement', 'missing'],
      ['pr', 'missing'],
    ])
    const ready = el.querySelector('path[data-state="ready"]')!
    expect(ready.getAttribute('fill')).toBe('#ffcc4d')
    expect(el.querySelector('path[data-state="missing"]')!.getAttribute('fill')).toBe('#ffffff08')
    expect(el.textContent).toContain('ready for review')
  })

  it('shows no ready slice while the task is not ready', () => {
    const el = mount(<PhasePie now={NOW} task={task('a', { phase: 'prd', ready: false, docs: ['04-prd-x.md'] })} />)
    expect(el.querySelector('path[data-state="ready"]')).toBeNull()
    expect(states(el).find(([id]) => id === 'prd')?.[1]).toBe('written')
  })

  it('puts the task, its worktree and its age above the pie, and the written phases in the middle', () => {
    const el = mount(<PhasePie now={NOW} task={task('a', { worktree: 'bobtail', createdAt: '2026-12-18T12:00:00Z' })} />)
    const head = el.querySelector('.piehead')!
    expect(head.compareDocumentPosition(el.querySelector('svg')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(head.textContent).toContain('bobtail · 3 days old')
    expect(el.querySelector('svg')!.textContent).toMatch(/\d+ \/ \d+phases written/)
    expect(el.querySelector('[data-result]')).toBeNull()
  })

  it('links the result in a new tab once there is one', () => {
    const url = 'https://github.com/acme/shop/pull/7'
    const el = mount(<PhasePie now={NOW} task={task('a', { phase: 'pr', result: { kind: 'pr', url } })} />)
    const link = el.querySelector('a[data-result="pr"]')!
    expect(link.getAttribute('href')).toBe(url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.textContent).toContain('pull request')
  })

  it('does not link a result that is not http(s)', () => {
    const el = mount(<PhasePie now={NOW} task={task('a', { phase: 'pr', result: { kind: 'pr', url: 'javascript:alert(1)' } })} />)
    expect(el.querySelector('a')).toBeNull()
    expect(el.textContent).toContain('phases written')
  })
})
