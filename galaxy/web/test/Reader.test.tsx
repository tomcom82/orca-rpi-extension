import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Comment } from '@protocol'
import { openDoc } from '../src/api'
import { applyEvent, openReader, pendingLine, reader, setGalaxy, setReaderComments, setReaderText, tasks, view } from '../src/state'
import { CommentList } from '../src/ui/CommentList'
import { activeSection, countBySection, Reader, readingEdge, scrollTopFor, sectionOf, sectionStarts, tocEntries } from '../src/ui/Reader'
import { reset, task } from './fixtures'

const DOC = '04-prd-x.md'
const TEXT = ['# PRD', '', '## Problem', '', 'A team runs agents.', '', '- Stars are projects.', ''].join('\n')
/** Three sections: PRD with Problem right under it (lines 1–5), Goals (7–9) and Out of scope (11–13). */
const SECTIONS = ['# PRD', '', '## Problem', '', 'A team runs agents.', '', '## Goals', '', 'See every task.', '', '### Out of scope', '', 'Editing.', ''].join('\n')

let root: HTMLElement
let requests: { url: string; method: string; body: unknown }[] = []
/** What the stand-in server answers GET comments with. */
let serverComments: Comment[] = []

function comment(
  id: string,
  paragraphLine: number,
  state: Comment['state'],
  text = `comment ${id}`,
  author = 'lead',
  extra: Partial<Comment> = {},
): Comment {
  return { id, doc: DOC, paragraphLine, text, author, createdAt: '2026-12-21T10:00:00.000Z', state, removed: false, quote: null, ...extra }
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
      const body = JSON.parse(init!.body as string) as { paragraphLine: number; text: string; quote: string }
      const saved = comment(`c${serverComments.length + 1}`, body.paragraphLine, 'draft', body.text, 'lead', { quote: body.quote })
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
function open(comments: Comment[] = [], text = TEXT) {
  openReader('a', DOC)
  setReaderText('a', DOC, text)
  setReaderComments('a', DOC, comments)
  mount()
}

/**
 * Opens SECTIONS in a reader 600 high over a document of 2000, its sections starting at 80, 900 and
 * 1600: jsdom lays nothing out, so the sizes and the headings' places are stood in. There is 1400 to
 * scroll, so the last heading stops 200 short of the top: over the last 600 the reading edge slides
 * down by those 200. A section holds on to 200, a third of the reader.
 */
function openSections(): HTMLElement {
  open([], SECTIONS)
  const scroller = root.querySelector('#reader') as HTMLElement
  Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true })
  Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true })
  for (const [line, top] of [[1, 80], [7, 900], [11, 1600]] as const) {
    block(line).getBoundingClientRect = () => ({ top: top - scroller.scrollTop }) as DOMRect
  }
  scrollReader(scroller, 0)
  return scroller
}

function scrollReader(scroller: HTMLElement, top: number) {
  scroller.scrollTop = top
  act(() => {
    scroller.dispatchEvent(new Event('scroll'))
  })
}

/** The lines of the blocks, and of the contents' entries, marked as the active section. */
const activeBlocks = () => [...root.querySelectorAll('.blk.active')].map((b) => Number(b.getAttribute('data-blk')))
const activeEntries = () => [...root.querySelectorAll('.tocitem.active')].map((a) => Number(a.getAttribute('data-toc')))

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

  it('a press scrolls to where its section is the active one', () => {
    const scroller = openSections()
    const scroll = vi.fn()
    scroller.scrollTo = scroll
    const press = (line: number) => act(() => (root.querySelector(`.toc [data-toc="${line}"]`) as HTMLElement).click())
    // Problem opens no section of its own: it shows from PRD, the heading it is right under.
    press(3)
    expect(scroll).toHaveBeenLastCalledWith({ top: 80, behavior: 'smooth' })
    // Goals starts at 900, 100 into the last 600 of scrolling, where the edge has begun to slide:
    // at 875 it has come down 25, onto the heading.
    press(7)
    expect(scroll).toHaveBeenLastCalledWith({ top: 875, behavior: 'smooth' })
    // Out of scope cannot reach the top: the scroll goes to the end, where the edge is on its heading.
    press(11)
    expect(scroll).toHaveBeenLastCalledWith({ top: 1400, behavior: 'smooth' })
  })

  it('a press scrolls to the heading itself in a document that is one section', () => {
    open()
    const scroller = root.querySelector('#reader') as HTMLElement
    Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true })
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true })
    block(3).getBoundingClientRect = () => ({ top: 150 }) as DOMRect
    const scroll = vi.fn()
    scroller.scrollTo = scroll
    act(() => (root.querySelector('.toc [data-toc="3"]') as HTMLElement).click())
    expect(scroll).toHaveBeenCalledWith({ top: 150, behavior: 'smooth' })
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

describe('the section in sight', () => {
  it('sectionStarts: every listed heading starts a section, but not one right under another', () => {
    const b = (line: number, tag: string) => ({ line, tag, text: 'x', html: '' })
    const starts = sectionStarts([b(1, 'p'), b(3, 'h1'), b(5, 'h2'), b(7, 'h3'), b(9, 'p'), b(11, 'h2'), b(13, 'h4'), b(15, 'h3')])
    // h1, h2 and h3 on lines 3–7 open one section; the h4 is not listed, so it is text of line 11's.
    expect(starts).toEqual([3, 11, 15])
    expect([1, 3, 7, 9, 13, 15, 40].map((line) => sectionOf(starts, line))).toEqual([null, 3, 3, 3, 11, 15, 15])
  })

  // 2000 high in a reader of 600: 1400 to scroll. The last section starts at 1960, 560 past that.
  const SCROLL = { view: 600, height: 2000, last: 1960 }

  it('readingEdge: the top edge, sliding down over the last screen of scrolling to end on the last heading', () => {
    expect([0, 500, 800].map((y) => readingEdge(y, SCROLL))).toEqual([0, 500, 800])
    expect(readingEdge(1100, SCROLL)).toBe(1380)
    expect(readingEdge(1400, SCROLL)).toBe(1960)
  })

  it('readingEdge: stays at the top edge when the last heading can reach it, and in a document that fits', () => {
    expect([800, 1100, 1400].map((y) => readingEdge(y, { ...SCROLL, last: 1400 }))).toEqual([800, 1100, 1400])
    expect(readingEdge(0, { view: 600, height: 400, last: 300 })).toBe(0)
  })

  it('readingEdge: with less than a screen to scroll it slides over all of it', () => {
    // 300 to scroll and the last heading at 700: 400 to come down.
    expect([0, 150, 300].map((y) => readingEdge(y, { view: 600, height: 900, last: 700 }))).toEqual([0, 350, 700])
  })

  it('scrollTopFor is readingEdge the other way round, within what there is to scroll', () => {
    for (const scroll of [SCROLL, { ...SCROLL, last: 1000 }, { view: 600, height: 900, last: 700 }]) {
      for (let top = 0; top <= scroll.last; top += 50) {
        expect(readingEdge(scrollTopFor(top, scroll), scroll)).toBeCloseTo(top)
      }
    }
    expect(scrollTopFor(-20, SCROLL)).toBe(0)
    expect(scrollTopFor(5000, SCROLL)).toBe(1400)
    // A document that fits has nowhere to go.
    expect(scrollTopFor(300, { view: 600, height: 400, last: 300 })).toBe(0)
  })

  it('activeSection: the first until its heading is reached, then the one the edge is in while enough of it is left', () => {
    // A long section, a short one of 60 and a long one; a section holds on to 200.
    const tops = [80, 900, 960]
    const at = (edge: number) => activeSection(tops, edge, 200)
    expect([0, 80, 500, 700].map(at)).toEqual([0, 0, 0, 0])
    // Less than 200 of the first is left: the next takes over, though its heading is still below.
    expect([701, 899, 900].map(at)).toEqual([1, 1, 1])
    // The one of 60 is hardly more than a heading: it stays until half of it is left, not 200.
    expect([930, 931, 2000].map(at)).toEqual([1, 2, 2])
    expect(activeSection([], 0, 200)).toBe(-1)
  })

  it('activeSection: a section shorter than what a long one holds on to stays until its heading has left', () => {
    // 150 long: it goes when 40 of it have left at the top, not when 200 or half of it is left.
    const at = (edge: number) => activeSection([100, 250, 2000], edge, 200)
    expect([100, 140, 141, 249].map(at)).toEqual([0, 0, 1, 1])
  })

  // Two short sections near the top and two at the end, the last one SCROLL's.
  const TOPS = [80, 140, 150, 900, 1900, 1960]

  it('every section has its turn, in order, on the way down the document', () => {
    const seen: number[] = []
    for (let y = 0; y <= 1400; y++) {
      const i = activeSection(TOPS, readingEdge(y, SCROLL), 200)
      if (seen[seen.length - 1] !== i) seen.push(i)
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('scrolling to a section makes it the active one, also when the scroll lands a pixel off', () => {
    for (const [i, top] of TOPS.entries()) {
      for (const off of [-1, 0, 1]) {
        const y = Math.max(0, Math.min(1400, Math.round(scrollTopFor(top, SCROLL)) + off))
        expect(activeSection(TOPS, readingEdge(y, SCROLL), 200)).toBe(i)
      }
    }
  })

  it('marks the blocks of the active section and its headings in the contents, and follows the scroll', () => {
    const scroller = openSections()
    // At the top: PRD, with Problem right under it and its text.
    expect([activeBlocks(), activeEntries()]).toEqual([[1, 3, 5], [1, 3]])
    scrollReader(scroller, 650)
    expect(activeBlocks()).toEqual([1, 3, 5])
    // Less than a third of the reader is left of it: Goals takes over.
    scrollReader(scroller, 720)
    expect([activeBlocks(), activeEntries()]).toEqual([[7, 9], [7]])
    // Near the end the edge is on its way down: 1240 reads off at 1387, with 213 of Goals left, and
    // 1260 at 1413, with 187. With the edge at the top, Goals would still be there at the end.
    scrollReader(scroller, 1240)
    expect(activeBlocks()).toEqual([7, 9])
    scrollReader(scroller, 1260)
    expect([activeBlocks(), activeEntries()]).toEqual([[11, 13], [11]])
    scrollReader(scroller, 1400)
    expect(activeBlocks()).toEqual([11, 13])
    scrollReader(scroller, 0)
    expect(activeBlocks()).toEqual([1, 3, 5])
  })

  it('follows the window being resized', () => {
    const scroller = openSections()
    scrollReader(scroller, 650)
    expect(activeBlocks()).toEqual([1, 3, 5])
    // In a reader of 900 there is 1100 to scroll, the last heading stops 500 short of the top, and
    // the edge is on its way down from 200 on: 650 reads off at 900, on the heading of Goals.
    Object.defineProperty(scroller, 'clientHeight', { value: 900, configurable: true })
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(activeBlocks()).toEqual([7, 9])
  })

  it('marks nothing in a document that is one section', () => {
    open()
    const scroller = root.querySelector('#reader') as HTMLElement
    scrollReader(scroller, 0)
    expect([activeBlocks(), activeEntries()]).toEqual([[], []])
    expect(root.querySelectorAll('.tocitem').length).toBe(2)
  })

  it('keeps the mark beside a comment marker', () => {
    openSections()
    act(() => setReaderComments('a', DOC, [comment('c1', 5, 'sent')]))
    expect(block(5).className).toBe('blk has active')
  })
})

describe('widening the columns', () => {
  const KEY = 'galaxy.reader.widths'
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  const scroller = () => root.querySelector('#reader') as HTMLElement
  const vars = () => ({ toc: scroller().style.getPropertyValue('--toc-w'), doc: scroller().style.getPropertyValue('--doc-w') })
  const grip = (where: '.toc' | '.doc') => root.querySelector(`${where} > .grip`) as HTMLElement

  /** Drags a grip to `x` from the reader's left edge, in a reader 1200 wide. */
  function drag(handle: HTMLElement, x: number) {
    Object.defineProperty(scroller(), 'clientWidth', { value: 1200, configurable: true })
    scroller().getBoundingClientRect = () => ({ left: 0, top: 0 }) as DOMRect
    act(() => {
      handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x - 40 }))
    })
    act(() => {
      handle.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x }))
    })
  }
  function letGo(handle: HTMLElement) {
    act(() => {
      handle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    })
  }

  it('opens with the default widths, or the ones saved', () => {
    open([], SECTIONS)
    expect(vars()).toEqual({ toc: '240px', doc: '860px' })
    render(null, root)
    localStorage.setItem(KEY, JSON.stringify({ toc: 300, doc: 1100 }))
    open([], SECTIONS)
    expect(vars()).toEqual({ toc: '300px', doc: '1100px' })
  })

  it('widens the contents and the document by dragging, and saves on letting go', () => {
    open([], SECTIONS)
    drag(grip('.toc'), 336)
    expect(vars().toc).toBe('320px')
    expect(localStorage.getItem(KEY)).toBeNull()
    letGo(grip('.toc'))
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ toc: 320, doc: 860 })

    // The contents now keep 16 + 320 + 14 = 350; centred, a document to 1100 would start at 150.
    drag(grip('.doc'), 1100)
    letGo(grip('.doc'))
    expect(vars().doc).toBe('750px')
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ toc: 320, doc: 750 })
  })

  it('puts a column back to its default on a double-click', () => {
    localStorage.setItem(KEY, JSON.stringify({ toc: 300, doc: 1100 }))
    open([], SECTIONS)
    act(() => {
      grip('.doc').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(vars()).toEqual({ toc: '300px', doc: '860px' })
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ toc: 300, doc: 860 })
  })

  it('drops the contents in a reader too narrow for them beside the document', () => {
    open([], SECTIONS)
    Object.defineProperty(scroller(), 'clientWidth', { value: 800, configurable: true })
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(scroller().classList.contains('narrow')).toBe(true)
    Object.defineProperty(scroller(), 'clientWidth', { value: 1200, configurable: true })
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(scroller().classList.contains('narrow')).toBe(false)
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
      body: { doc: DOC, paragraphLine: 7, text: 'Name the star colour.', quote: 'Stars are projects.' },
    })
    const listed = root.querySelector('[data-comment="c1"]')!
    expect(listed.textContent).toContain('line 7 · Stars are projects.')
    expect(listed.textContent).toContain('sent · waiting for Send review')
    expect(block(7).classList.contains('has')).toBe(true)
    expect(block(7).querySelector('.count')?.textContent).toBe('1')
  })

  it('shows who wrote each comment', () => {
    open([comment('a1', 5, 'draft', 'One.', 'Tom'), comment('a2', 7, 'resolved', 'Two.', 'Laurens')])
    const by = (id: string) => root.querySelector(`[data-comment="${id}"] .by`)?.getAttribute('data-author')
    expect([by('a1'), by('a2')]).toEqual(['Tom', 'Laurens'])
  })

  it('marks a comment "paragraph changed" when no block holds its line and it has no quote', () => {
    open([comment('c1', 5, 'delivered'), comment('c2', 1, 'delivered'), comment('c3', 1, 'delivered', 'x', 'lead', { quote: 'Old intro.' })], `\n\n${TEXT}`)
    expect(root.querySelector('[data-comment="c1"] .quote')?.textContent).toBe('line 5 · Problem')
    expect(root.querySelector('[data-comment="c2"] .quote')?.textContent).toBe('line 1 · paragraph changed')
    expect(root.querySelector('[data-comment="c3"] .quote')?.textContent).toBe('line 1 · Old intro.')
  })

  it('a comment on a line inside a block marks that block and quotes it', () => {
    const scrolled: string[] = []
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.getAttribute('data-blk') ?? '')
    }
    try {
      open([comment('c1', 6, 'delivered')], ['# PRD', '', '## Problem', '', 'A team runs', 'agents daily.', ''].join('\n'))
      expect(block(5).classList.contains('has')).toBe(true)
      expect(block(5).querySelector('.count')?.textContent).toBe('1')
      expect(root.querySelector('[data-comment="c1"] .quote')?.textContent).toContain('line 6 · A team runs')
      act(() => (root.querySelector('[data-comment="c1"]') as HTMLElement).click())
      expect(scrolled).toEqual(['5'])
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
    }
  })

  it('a comment whose paragraph was removed shows its quote marked "removed", its marker on the next block', () => {
    open([comment('c1', 7, 'resolved', 'Cut this.', 'lead', { removed: true, quote: 'An old paragraph.' })])
    expect(root.querySelector('[data-comment="c1"] .quote')?.textContent).toBe('line 7 · An old paragraph. removed')
    expect(root.querySelector('[data-comment="c1"] .quote .changed')?.textContent).toBe('removed')
    expect(block(7).classList.contains('resolved')).toBe(true)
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
