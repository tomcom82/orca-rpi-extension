import { describe, expect, it } from 'vitest'
import { lineMap, MAX_LCS_CELLS } from '../src/line-map'

const doc = (...lines: string[]) => lines.join('\n')

const V1 = doc(
  '# Title', //       1
  '', //              2
  'First para.', //   3
  '', //              4
  'Second para', //   5
  'continues.', //    6
  '', //              7
  'Third para.', //   8
  '',
)

describe('lineMap', () => {
  it('keeps every line of an identical text', () => {
    const map = lineMap(V1, V1)
    for (const line of [1, 3, 5, 6, 8]) expect(map(line)).toEqual({ line, removed: false })
  })

  it('shifts lines when lines are inserted above', () => {
    const map = lineMap(V1, doc('# Title', '', 'New intro.', '', 'More.', '', 'First para.', '', 'Second para', 'continues.', '', 'Third para.', ''))
    expect(map(1)).toEqual({ line: 1, removed: false })
    expect(map(3)).toEqual({ line: 7, removed: false })
    expect(map(5)).toEqual({ line: 9, removed: false })
    expect(map(8)).toEqual({ line: 12, removed: false })
  })

  it('keeps a paragraph reworded with the same line count', () => {
    const map = lineMap(V1, doc('# Title', '', 'First para.', '', 'Second paragraph', 'goes on.', '', 'Third para.', ''))
    expect(map(5)).toEqual({ line: 5, removed: false })
    expect(map(6)).toEqual({ line: 5, removed: false })
    expect(map(8)).toEqual({ line: 8, removed: false })
  })

  it('keeps a paragraph reworded with a different line count, and shifts the ones below', () => {
    const map = lineMap(V1, doc('# Title', '', 'First para.', '', 'Second', 'paragraph', 'goes on.', '', 'Third para.', ''))
    expect(map(5)).toEqual({ line: 5, removed: false })
    expect(map(8)).toEqual({ line: 9, removed: false })
  })

  it('puts a split paragraph on its first half', () => {
    const map = lineMap(V1, doc('# Title', '', 'First para.', '', 'Second part one.', '', 'Second part two.', '', 'Third para.', ''))
    expect(map(5)).toEqual({ line: 5, removed: false })
    expect(map(8)).toEqual({ line: 9, removed: false })
  })

  it('moves a deleted paragraph to the next paragraph, not the blank line', () => {
    const map = lineMap(V1, doc('# Title', '', 'First para.', '', 'Third para.', ''))
    expect(map(5)).toEqual({ line: 5, removed: true })
    expect(map(6)).toEqual({ line: 5, removed: true })
    expect(map(3)).toEqual({ line: 3, removed: false })
    expect(map(8)).toEqual({ line: 5, removed: false })
  })

  it('moves a paragraph deleted at the end to the last paragraph', () => {
    const map = lineMap(V1, doc('# Title', '', 'First para.', '', 'Second para', 'continues.', ''))
    expect(map(8)).toEqual({ line: 5, removed: true })
  })

  it('treats a paragraph replaced only by blank lines as deleted', () => {
    const map = lineMap(V1, doc('# Title', '', 'First para.', '', '', '', 'Third para.', ''))
    expect(map(5)).toEqual({ line: 7, removed: true })
  })

  it('shifts every line when front matter grows', () => {
    const old = doc('---', 'title: x', '---', '', '# H', '', 'Body.')
    const map = lineMap(old, doc('---', 'title: x', 'status: draft', '---', '', '# H', '', 'Body.'))
    expect(map(5)).toEqual({ line: 6, removed: false })
    expect(map(7)).toEqual({ line: 8, removed: false })
  })

  it('shifts the list items below an item added above', () => {
    const map = lineMap(doc('- one', '- two', '- three'), doc('- zero', '- one', '- two', '- three'))
    expect(map(1)).toEqual({ line: 2, removed: false })
    expect(map(3)).toEqual({ line: 4, removed: false })
  })

  it('never lands on a blank line, and clamps lines past the end', () => {
    const map = lineMap(V1, V1)
    expect(map(2)).toEqual({ line: 3, removed: false })
    expect(map(99)).toEqual({ line: 8, removed: false })
  })

  it('sends every changed line to the first changed line when the middle is too large for the LCS', () => {
    const size = Math.ceil(Math.sqrt(MAX_LCS_CELLS)) + 1
    const old = ['top', ...Array.from({ length: size }, (_, i) => `old ${i}`), 'bottom']
    const next = ['top', '', ...Array.from({ length: size }, (_, i) => `new ${i}`), 'bottom']
    const map = lineMap(old.join('\n'), next.join('\n'))
    expect(map(1)).toEqual({ line: 1, removed: false })
    expect(map(2)).toEqual({ line: 3, removed: false })
    expect(map(size + 1)).toEqual({ line: 3, removed: false })
    expect(map(size + 2)).toEqual({ line: size + 3, removed: false })
  })
})
