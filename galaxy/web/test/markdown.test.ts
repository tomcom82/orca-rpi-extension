import { describe, expect, it } from 'vitest'
import { blockAt, blocks, renderMarkdown } from '../src/markdown'

const DOC = [
  '# 3D Artifact Viewer', // 1
  '', // 2
  '## Problem to Solve', // 3
  '', // 4
  'A team runs agents', // 5
  'in many worktrees.', // 6
  '', // 7
  '- Stars are projects.', // 8
  '- Planets are worktrees.', // 9
  '', // 10
  '3. third', // 11
  '4. fourth', // 12
  '', // 13
  '```ts', // 14
  'const x = 1', // 15
  '```', // 16
  '', // 17
  '| a | b |', // 18
  '| - | - |', // 19
  '| 1 | 2 |', // 20
].join('\n')

describe('renderMarkdown', () => {
  it('puts the source line on every block, a heading and a list item too', () => {
    const div = document.createElement('div')
    div.innerHTML = renderMarkdown(DOC)
    const line = (selector: string) => [...div.querySelectorAll(selector)].map((el) => el.getAttribute('data-line'))
    expect(line('h1')).toEqual(['1'])
    expect(line('h2')).toEqual(['3'])
    expect(line('p')).toEqual(['5'])
    expect(line('li')).toEqual(['8', '9', '11', '12'])
    expect(line('table')).toEqual(['18'])
    expect(line('pre code')).toEqual(['14'])
  })

  it('renders raw HTML as text, never as markup', () => {
    const html = renderMarkdown('Hi <script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('href="javascript:')
  })

  it('opens links in a new tab', () => {
    expect(renderMarkdown('[PR](https://example.com/pr/1)')).toContain(
      '<a href="https://example.com/pr/1" target="_blank" rel="noopener noreferrer">',
    )
  })
})

describe('blocks', () => {
  it('cuts the document into commentable blocks with their first line and text', () => {
    expect(blocks(DOC).map((b) => [b.line, b.tag, b.text])).toEqual([
      [1, 'h1', '3D Artifact Viewer'],
      [3, 'h2', 'Problem to Solve'],
      [5, 'p', 'A team runs agents in many worktrees.'],
      [8, 'li', 'Stars are projects.'],
      [9, 'li', 'Planets are worktrees.'],
      [11, 'li', 'third'],
      [12, 'li', 'fourth'],
      [14, 'code', 'const x = 1'],
      [18, 'table', 'a b 1 2'],
    ])
  })

  it('keeps each list item in its list, numbered as in the document', () => {
    const items = blocks(DOC).filter((b) => b.tag === 'li')
    expect(items[0]!.html).toMatch(/^<ul>\s*<li data-line="8">Stars are projects\.<\/li>\s*<\/ul>/)
    expect(items[2]!.html).toMatch(/^<ol start="3">/)
    expect(items[3]!.html).toMatch(/^<ol start="4">/)
  })

  it('hides YAML front matter but keeps the source lines of what follows', () => {
    const source = '---\ntype: prd\nflow: prd → tdd\n---\n\n# Title\n\nText.\n'
    const list = blocks(source)
    expect(list.map((b) => [b.tag, b.line])).toEqual([
      ['h1', 6],
      ['p', 8],
    ])
    // A thematic break later in the text is not front matter.
    expect(blocks('# A\n\n---\n\nB\n').map((b) => b.tag)).toEqual(['h1', 'hr', 'p'])
  })

  it('marks a mermaid block as a diagram, with its source, and leaves other code alone', () => {
    const source = '# Flow\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n```ts\nconst a = 1\n```\n'
    const [, diagram, code] = blocks(source)
    expect(diagram).toMatchObject({ line: 3, mermaid: 'graph TD\n  A --> B\n' })
    expect(code!.mermaid).toBeUndefined()
    expect(code!.line).toBe(8)
  })
})

describe('blockAt', () => {
  const list = blocks(['', '# Title', '', 'A team runs agents', 'in many worktrees.', '', 'Last.'].join('\n'))
  const at = (line: number) => blockAt(list, line)?.line

  it('finds the block a line starts', () => {
    expect([at(2), at(4), at(7)]).toEqual([2, 4, 7])
  })

  it('finds the block a line falls inside, and the one before a blank line', () => {
    expect(at(5)).toBe(4)
    expect(at(6)).toBe(4)
    expect(at(99)).toBe(7)
  })

  it('finds no block for a line before the first one', () => {
    expect(at(1)).toBeUndefined()
    expect(blockAt([], 3)).toBeUndefined()
  })
})
