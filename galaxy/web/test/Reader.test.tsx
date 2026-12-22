import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Comment } from '@protocol'
import { openDoc } from '../src/api'
import { applyEvent, openReader, pendingLine, reader, setGalaxy, setReaderComments, setReaderText, tasks, view } from '../src/state'
import { CommentList } from '../src/ui/CommentList'
import { countBySection, Reader, tocEntries } from '../src/ui/Reader'
import { reset, task } from './fixtures'

const DOC = '04-prd-x.md'
const TEXT = ['# PRD', '', '## Problem', '', 'A team runs agents.', '', '- Stars are projects.', ''].join('\n')

let root: HTMLElement
let requests: { url: string; method: string; body: unknown }[] = []
/** What the stand-in server answers GET comments with. */
let serverComments: Comment[] = []

function comment(id: string, paragraphLine: number, state: Comment['state'], text = `comment ${id}`): Comment {
  return { id, doc: DOC, paragraphLine, text, author: 'lead', createdAt: '2026-12-21T10:00:00.000Z', state }
}

function reply(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
}

beforeEach(() => {
  reset()
  reader.value = { text: null, comments: [], error: null }
  requests = []
  serverComments = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    requests.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : undefined })
    if (method === 'GET' && url.includes('/docs/')) return reply(TEXT)
    if (method === 'GET' && url.includes('/comments')) return reply(serverComments)
    if (method === 'PATCH') {
      const id = url.split('/').pop()
      const { text } = JSON.parse(init!.body as string) as { text: string }
      serverComments = serverComments.map((c) => (c.id === id ? { ...c, text } : c))
      return reply(serverComments.find((c) => c.id === id))
    }
    if (method === 'DELETE') {
      const id = url.split('/').pop()
      serverComments = serverComments.filter((c) => c.id !== id)
      return new Response(null, { status: 204 })
    }
    if (url.endsWith('/comments')) {
      const body = JSON.parse(init!.body as string) as { paragraphLine: number; text: string }
      const saved = comment(`c${serverComments.length + 1}`, body.paragraphLine, 'draft', body.text)
      serverComments = [...serverComments, saved]
      return reply(saved, 201)
    }
    if (url.endsWith('/reviews')) {
      serverComments = serverComments.map((c) => (c.state === 'draft' ? { ...c, state: 'sent' } : c))
      return reply({ id: 'r1', taskId: 'a', doc: DOC, comments: serverComments, createdAt: '' }, 201)
    }
    return reply({ error: 'no route' }, 404)
  })
  setGalaxy([{ name: 'orca-rpi-extension', tasks: [task('a', { phase: 'prd', ready: true, docs: [DOC], worktree: 'bobtail' })] }])
  root = document.createElement('div')
  document.body.appendChild(root)
})

afterEach(() => {
  render(null, root)
  root.remove()
  vi.unstubAllGlobals()
})

function mount() {
  const t = tasks.value.get('a')!
  act(() =>
    render(
      <>
        <Reader taskId="a" doc={DOC} />
        <aside>
          <CommentList task={t} doc={DOC} />
        </aside>
      </>,
      root,
    ),
  )
}

/** Opens the reader on the PRD with its text loaded, as openDoc does. */
function open(comments: Comment[] = []) {
  openReader('a', DOC)
  setReaderText('a', DOC, TEXT)
  setReaderComments('a', DOC, comments)
  mount()
}

const block = (line: number) => root.querySelector(`[data-blk="${line}"]`) as HTMLElement
const textarea = () => root.querySelector('.cbox textarea') as HTMLTextAreaElement | null
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement

function type(value: string) {
  const area = textarea()!
  area.value = value
  area.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('table of contents', () => {
  it('lists h1–h3 with their level, and counts open comments per section', () => {
    open([comment('c1', 5, 'draft'), comment('c2', 7, 'delivered'), comment('c3', 5, 'resolved'), comment('c4', 1, 'sent')])
    const items = [...root.querySelectorAll('.toc [data-toc]')]
    expect(items.map((a) => [a.getAttribute('data-toc'), a.className.match(/lvl\d/)?.[0], a.querySelector('span')?.textContent])).toEqual([
      ['1', 'lvl0', 'PRD'],
      ['3', 'lvl1', 'Problem'],
    ])
    // Lines 5 and 7 are under Problem; the resolved one does not count.
    expect(items.map((a) => a.querySelector('.toccount')?.textContent ?? '')).toEqual(['1', '2'])
    expect(root.querySelector('#reader')!.classList.contains('has-toc')).toBe(true)
  })

  it('scrolls to the heading on click', () => {
    open()
    const scroll = vi.fn()
    block(3).scrollIntoView = scroll
    act(() => (root.querySelector('.toc [data-toc="3"]') as HTMLElement).click())
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
  })

  it('is left out for a document with fewer than two headings', () => {
    openReader('a', DOC)
    setReaderText('a', DOC, '# Only\n\nText.\n')
    mount()
    expect(root.querySelector('.toc')).toBeNull()
    expect(root.querySelector('#reader')!.classList.contains('has-toc')).toBe(false)
  })

  it('tocEntries skips deeper headings and empty ones; countBySection skips lines before the first heading', () => {
    const b = (line: number, tag: string, text: string) => ({ line, tag, text, html: '' })
    const entries = tocEntries([b(1, 'p', 'intro'), b(3, 'h2', 'A'), b(5, 'h4', 'deep'), b(7, 'h3', ' '), b(9, 'h3', 'B')])
    expect(entries).toEqual([
      { line: 3, level: 2, text: 'A' },
      { line: 9, level: 3, text: 'B' },
    ])
    expect([...countBySection(entries, [1, 3, 5, 9, 12])]).toEqual([
      [3, 2],
      [9, 2],
    ])
  })
})

describe('Reader', () => {
  it('scrolls to the line a reloaded URL names, once, to the block holding it', () => {
    const scrolled: string[] = []
    // jsdom has no scrollIntoView.
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.getAttribute('data-blk') ?? '')
    }
    try {
      pendingLine.value = 6
      open()
      // Line 6 is the blank after block 5, so block 5 is where it was.
      expect(scrolled).toEqual(['5'])
      expect(pendingLine.value).toBeNull()
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
    }
  })

  it('renders each block with its source line', () => {
    open()
    expect([...root.querySelectorAll('[data-blk]')].map((b) => b.getAttribute('data-blk'))).toEqual(['1', '3', '5', '7'])
    expect(block(5).textContent).toContain('A team runs agents.')
    expect(root.textContent).toContain('task-a / 04-prd-x.md · synced from worktree bobtail')
  })

  it('`+` opens a comment box under its block', () => {
    open()
    expect(textarea()).toBeNull()
    act(() => (block(5).querySelector('.add') as HTMLElement).click())
    expect(block(5).querySelector('.cbox textarea')).not.toBeNull()
  })

  it('keeps typed text through an SSE re-render', () => {
    open()
    act(() => (block(5).querySelector('.add') as HTMLElement).click())
    act(() => type('Say who the lead is.'))
    act(() => {
      setReaderComments('a', DOC, [comment('c9', 3, 'sent')])
      applyEvent({ type: 'task.updated', task: task('a', { phase: 'prd', ready: false, docs: [DOC], worktree: 'bobtail' }) })
      setReaderText('a', DOC, TEXT + '\nA new paragraph.\n')
    })
    expect(root.querySelector('[data-comment="c9"]')).not.toBeNull()
    expect(textarea()?.value).toBe('Say who the lead is.')
  })

  it('saves a comment against the block line and shows it as a draft', async () => {
    open()
    act(() => (block(7).querySelector('.add') as HTMLElement).click())
    act(() => type('  Name the star colour.  '))
    act(() => button('Comment').click())
    await vi.waitFor(() => expect(textarea()).toBeNull())
    expect(requests.find((r) => r.method === 'POST')).toEqual({
      url: '/api/tasks/a/comments',
      method: 'POST',
      body: { doc: DOC, paragraphLine: 7, text: 'Name the star colour.' },
    })
    const listed = root.querySelector('[data-comment="c1"]')!
    expect(listed.textContent).toContain('line 7 · Stars are projects.')
    expect(listed.textContent).toContain('sent · waiting for Send review')
    expect(block(7).classList.contains('has')).toBe(true)
    expect(block(7).querySelector('.count')?.textContent).toBe('1')
  })

  it('marks a comment "paragraph changed" when its line is gone', () => {
    open([comment('c1', 5, 'delivered'), comment('c2', 6, 'delivered')])
    expect(root.querySelector('[data-comment="c1"] .quote')?.textContent).toBe('line 5 · A team runs agents.')
    expect(root.querySelector('[data-comment="c2"] .quote')?.textContent).toBe('line 6 · paragraph changed')
  })

  it('shows each state as in the mockup; a resolved block is marked green, not yellow', () => {
    open([comment('d', 1, 'draft'), comment('s', 3, 'sent'), comment('w', 5, 'delivered'), comment('r', 7, 'resolved')])
    const chip = (id: string) => root.querySelector(`[data-comment="${id}"] .chip`)?.textContent
    expect([chip('d'), chip('s'), chip('w'), chip('r')]).toEqual(['sent · waiting for Send review', 'sent', 'with agent', 'resolved'])
    expect(block(5).classList.contains('has')).toBe(true)
    expect(block(7).classList.contains('has')).toBe(false)
    expect(block(7).classList.contains('resolved')).toBe(true)
    expect(block(7).querySelector('.count')?.textContent).toBe('1')
  })

  it('a block with an open and a resolved comment stays yellow and counts the open one', () => {
    open([comment('r', 5, 'resolved'), comment('w', 5, 'delivered')])
    expect(block(5).classList.contains('has')).toBe(true)
    expect(block(5).classList.contains('resolved')).toBe(false)
    expect(block(5).querySelector('.count')?.textContent).toBe('1')
  })

  it('edits a comment not yet sent in place, starting from its text', async () => {
    serverComments = [comment('d', 5, 'draft', 'Say who.'), comment('s', 3, 'sent')]
    open(serverComments)
    expect(root.querySelector('[data-comment="s"] button.edit')).toBeNull()

    act(() => (root.querySelector('[data-comment="d"] button.edit') as HTMLButtonElement).click())
    expect(textarea()!.value).toBe('Say who.')
    act(() => type('Say who the lead is.'))
    act(() => button('Save').click())
    await vi.waitFor(() => expect(textarea()).toBeNull())
    expect(requests.find((r) => r.method === 'PATCH')).toEqual({
      url: '/api/tasks/a/comments/d',
      method: 'PATCH',
      body: { text: 'Say who the lead is.' },
    })
    expect(root.querySelector('[data-comment="d"] .text')?.textContent).toBe('Say who the lead is.')
  })

  it('Cancel leaves an edited comment as it was', () => {
    open([comment('d', 5, 'draft', 'Say who.')])
    act(() => (root.querySelector('[data-comment="d"] button.edit') as HTMLButtonElement).click())
    act(() => type('something else'))
    act(() => button('Cancel').click())
    expect(textarea()).toBeNull()
    expect(root.querySelector('[data-comment="d"] .text')?.textContent).toBe('Say who.')
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false)
  })

  it('only a comment not yet sent can be deleted, and deleting it drops its marker and count', async () => {
    serverComments = [comment('d', 5, 'draft'), comment('s', 3, 'sent'), comment('w', 7, 'delivered'), comment('r', 1, 'resolved')]
    open(serverComments)
    const del = (id: string) => root.querySelector(`[data-comment="${id}"] button.del`) as HTMLButtonElement | null
    expect([del('d'), del('s'), del('w'), del('r')].map((b) => b !== null)).toEqual([true, false, false, false])
    expect(button('Send review').textContent).toBe('Send review (1)')

    act(() => del('d')!.click())
    await vi.waitFor(() => expect(root.querySelector('[data-comment="d"]')).toBeNull())
    expect(requests.find((r) => r.method === 'DELETE')?.url).toBe('/api/tasks/a/comments/d')
    expect(block(5).classList.contains('has')).toBe(false)
    expect(button('Send review').textContent).toBe('Send review (0)')
  })

  it('Send review sends the drafts and counts them', async () => {
    serverComments = [comment('c1', 1, 'draft'), comment('c2', 3, 'draft'), comment('c3', 5, 'delivered')]
    open(serverComments)
    expect(button('Send review').textContent).toBe('Send review (2)')
    act(() => button('Send review').click())
    await vi.waitFor(() => expect(button('Send review').textContent).toBe('Send review (0)'))
    expect(requests.filter((r) => r.method === 'POST')).toEqual([{ url: '/api/tasks/a/reviews', method: 'POST', body: { doc: DOC } }])
    expect(button('Send review').disabled).toBe(true)
  })
})

describe('openDoc', () => {
  it('opens the reader and loads the document and its comments', async () => {
    serverComments = [comment('c1', 3, 'sent')]
    await openDoc('a', DOC)
    expect(view.value).toEqual({ mode: 'reader', project: 'orca-rpi-extension', taskId: 'a', doc: DOC })
    expect(reader.value.text).toBe(TEXT)
    expect(reader.value.comments.map((c) => c.id)).toEqual(['c1'])
    expect(requests.map((r) => r.url)).toEqual(['/api/tasks/a/docs/04-prd-x.md', `/api/tasks/a/comments?doc=${DOC}`])
  })
})
