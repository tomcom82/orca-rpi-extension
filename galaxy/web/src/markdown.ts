// Markdown for the reader. markdown-it with raw HTML off, so a document cannot inject markup or
// script; links open in a new tab. Every block carries `data-line`: its first source line, from 1,
// which is the line a paragraph comment stores.
import MarkdownIt from 'markdown-it'

type Token = ReturnType<MarkdownIt['parse']>[number]

const md = new MarkdownIt({ html: false, linkify: true, typographer: false })

md.core.ruler.push('data_line', (state) => {
  for (const token of state.tokens) {
    if (token.block && token.map && token.nesting !== -1) token.attrSet('data-line', String(token.map[0] + 1))
  }
})

const renderLink = md.renderer.rules.link_open
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx]!.attrSet('target', '_blank')
  tokens[idx]!.attrSet('rel', 'noopener noreferrer')
  return renderLink ? renderLink(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
}

/** A leading `---` YAML front matter block (the RPI documents' type, repos, flow) is metadata, not
 *  text: blanked out line for line, so every later block keeps its source line for comments. */
export function withoutFrontMatter(source: string): string {
  const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  if (!match) return source
  return match[0].replace(/[^\n]/g, '') + source.slice(match[0].length)
}

/** The whole document as HTML, every block with `data-line`. */
export function renderMarkdown(source: string): string {
  return md.render(withoutFrontMatter(source))
}

/** A piece of the document the lead can comment on: a heading, paragraph, list item, table… */
export type Block = {
  /** The first source line, from 1: what a comment's `paragraphLine` points at. */
  line: number
  /** The block's element: p, h1…h6, li, pre, table, blockquote, hr. */
  tag: string
  /** Safe HTML of the block alone. */
  html: string
  /** Its plain text, for the quote in the comment list. */
  text: string
  /** The diagram source of a ```mermaid block; the reader draws it instead of `html`. */
  mermaid?: string
}

/** The document cut into commentable blocks, in order: each top-level block, and each top-level
 *  list item on its own (wrapped in its list, numbered as in the document). */
export function blocks(source: string): Block[] {
  const env = {}
  const tokens = md.parse(withoutFrontMatter(source), env)
  const render = (part: Token[]) => md.renderer.render(part, md.options, env)
  const out: Block[] = []
  let i = 0
  while (i < tokens.length) {
    const open = tokens[i]!
    const end = closing(tokens, i)
    if (open.type === 'bullet_list_open' || open.type === 'ordered_list_open') {
      const close = tokens[end]!
      const start = Number(open.attrGet('start') ?? 1)
      let n = 0
      for (let j = i + 1; j < end; ) {
        const itemEnd = closing(tokens, j)
        const item = tokens.slice(j, itemEnd + 1)
        const wrapper = Object.assign(Object.create(Object.getPrototypeOf(open)), open) as Token
        wrapper.attrs = (open.attrs ?? []).filter(([name]) => name !== 'data-line' && name !== 'start')
        if (open.type === 'ordered_list_open' && start + n !== 1) wrapper.attrSet('start', String(start + n))
        out.push(block(tokens[j]!, 'li', render([wrapper, ...item, close]), item))
        n++
        j = itemEnd + 1
      }
    } else {
      const part = tokens.slice(i, end + 1)
      out.push(block(open, open.tag || open.type, render(part), part))
    }
    i = end + 1
  }
  return out.filter((b) => b.line > 0)
}

/** The block a line falls in: the last block starting at or before it. */
export function blockAt(list: Block[], line: number): Block | undefined {
  let found: Block | undefined
  for (const b of list) {
    if (b.line > line) break
    found = b
  }
  return found
}

function block(first: Token, tag: string, html: string, part: Token[]): Block {
  const out: Block = { line: first.map ? first.map[0] + 1 : 0, tag, html, text: plainText(part) }
  if (first.type === 'fence' && first.info.trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid') out.mermaid = first.content
  return out
}

/** The index of the token closing the one at `at` (itself when it opens nothing). */
function closing(tokens: Token[], at: number): number {
  if (tokens[at]!.nesting !== 1) return at
  let depth = 0
  for (let j = at; j < tokens.length; j++) {
    depth += tokens[j]!.nesting
    if (depth === 0) return j
  }
  return tokens.length - 1
}

function plainText(part: Token[]): string {
  const words: string[] = []
  for (const token of part) {
    if (token.type === 'inline') {
      words.push(
        (token.children ?? [])
          .map((c) => (c.type === 'text' || c.type === 'code_inline' ? c.content : c.type.endsWith('break') ? ' ' : ''))
          .join(''),
      )
    } else if (token.type === 'fence' || token.type === 'code_block') {
      words.push(token.content.trim())
    }
  }
  return words.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}
