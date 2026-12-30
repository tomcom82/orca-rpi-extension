// The document reader over the galaxy: the rendered Markdown, one block per paragraph, heading or
// list item. The block under the pointer shows `+`; a comment is saved at once against the block's
// first line. Blocks with open comments carry a yellow marker and their count; blocks whose comments
// are all resolved carry the same marker in the resolved chip's green. A table of contents beside
// the document lists its headings with the open comments under each.
//
// The section in sight is the active one: all of its text is in the highlight's yellow (style.css)
// and the contents mark its headings. It follows the scroll, and a press on the contents scrolls to
// where the section pressed is the active one.
//
// The contents and the document each have a grip on their right edge to widen them (readerWidths.ts).
import type { ComponentChildren } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { postComment } from '../api'
import { blockAt, type Block } from '../markdown'
import { noteReaderLine } from '../router'
import { back, pendingLine, reader, readerBlocks, taskName, tasks } from '../state'
import { CommentBox } from './CommentBox'
import { Mermaid } from './Mermaid'
import {
  DEFAULT_WIDTHS,
  docWidthAt,
  loadWidths,
  saveWidths,
  tocSpace,
  tocWidthAt,
  tooNarrowForToc,
  type Widths,
} from './readerWidths'

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

/** How much of the reader's height the section at its top has to fill to stay the active one. */
const HOLD = 1 / 3
/** How much of a section shorter than that may have left at the top: about its heading. */
const HEADING = 40

/** The block element of a comment's line, to scroll to. */
export function blockElement(line: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#reader [data-blk="${line}"]`)
}

/** A heading of the table of contents: its block line, level (h1 → 1) and text. */
export type TocEntry = { line: number; level: number; text: string }

/** Whether the contents list this block: a heading h1–h3 with text. */
const listed = (b: Block) => /^h[1-3]$/.test(b.tag) && b.text.trim() !== ''

/** The headings to list: h1–h3, in document order. */
export function tocEntries(list: Block[]): TocEntry[] {
  return list.filter(listed).map((b) => ({ line: b.line, level: Number(b.tag[1]), text: b.text.trim() }))
}

/**
 * The lines the document's sections start at: each heading of the contents with everything up to
 * the next one. A heading right under another opens no section of its own: a chapter's heading
 * and its first part's are highlighted together, with the text under them.
 */
export function sectionStarts(list: Block[]): number[] {
  const starts: number[] = []
  let underHeading = false
  for (const b of list) {
    if (listed(b) && !underHeading) starts.push(b.line)
    underHeading = listed(b)
  }
  return starts
}

/** The start of the section `line` is in: the last of `starts` at or above it; null before the first. */
export function sectionOf(starts: number[], line: number): number | null {
  let owner: number | null = null
  for (const start of starts) if (start <= line) owner = start
  return owner
}

/** Per heading line, how many of `lines` fall under it: from it up to the next heading. */
export function countBySection(entries: TocEntry[], lines: number[]): Map<number, number> {
  const out = new Map<number, number>()
  const headings = entries.map((e) => e.line)
  for (const line of lines) {
    const owner = sectionOf(headings, line)
    if (owner !== null) out.set(owner, (out.get(owner) ?? 0) + 1)
  }
  return out
}

/** The reader as scrolled: its height, the document's, and the offset the last section starts at. */
export type Scroll = { view: number; height: number; last: number }

/** How far there is to scroll, the stretch at the end the reading edge slides over, and how far it slides. */
function slideOf({ view, height, last }: Scroll) {
  const most = Math.max(0, height - view)
  return { most, over: Math.min(view, most), by: Math.max(0, last - most) }
}

/**
 * Where the active section is read off, as an offset into the document: at the reader's top edge.
 * A last section too short for its heading to reach the top would never have its turn, so over the
 * last screen of scrolling the edge slides down, just far enough to be on that heading at the end.
 */
export function readingEdge(scrollTop: number, scroll: Scroll): number {
  const { most, over, by } = slideOf(scroll)
  const left = most - scrollTop
  return over > 0 && left < over ? scrollTop + by * (1 - left / over) : scrollTop
}

/** The scroll position that puts the reading edge at `top`: `readingEdge` the other way round. */
export function scrollTopFor(top: number, scroll: Scroll): number {
  const { most, over, by } = slideOf(scroll)
  const from = most - over
  const at = top <= from || over === 0 ? top : from + ((top - from) * over) / (over + by)
  return Math.max(0, Math.min(at, most))
}

/**
 * The active section, as an index into `tops`, the offsets the sections start at, in order: the
 * first one from the reading edge down that is in sight for the most part. That is the section the
 * edge runs through while `hold` of it is left below the edge, or all of it but its heading when it
 * is shorter than that; otherwise the next one, which starts in sight. So a tail of a few lines
 * never has the highlight. Before the first section it is the first one; -1 without sections.
 */
export function activeSection(tops: number[], edge: number, hold: number): number {
  let at = -1
  while (at + 1 < tops.length && tops[at + 1] <= edge) at++
  if (at < 0) return tops.length ? 0 : -1
  if (at === tops.length - 1) return at
  const size = tops[at + 1] - tops[at]
  const left = tops[at + 1] - edge
  return left >= Math.min(hold, size - Math.min(HEADING, size / 2)) ? at : at + 1
}

/** The offsets in the scrolled document that the blocks on `lines` start at; 0 for a line without one. */
function offsetsOf(scroller: HTMLElement, lines: number[]): number[] {
  const origin = scroller.getBoundingClientRect().top + scroller.clientTop - scroller.scrollTop
  return lines.map((line) => (blockElement(line)?.getBoundingClientRect().top ?? origin) - origin)
}

/** The reader as scrolled, read from the page: `tops` are the offsets its sections start at. */
function scrollOf(scroller: HTMLElement, tops: number[]): Scroll {
  return { view: scroller.clientHeight, height: scroller.scrollHeight, last: tops[tops.length - 1] ?? 0 }
}

/** The start line of the active section, following the scroll; null without sections. */
/** `layout` is anything that moves the blocks, such as the column widths: a change measures again. */
function useActiveSection(starts: number[], layout: unknown): number | null {
  const [active, setActive] = useState<number | null>(null)
  useEffect(() => {
    const scroller = document.getElementById('reader')
    if (!scroller || !starts.length) return setActive(null)
    const update = () => {
      const tops = offsetsOf(scroller, starts)
      const edge = readingEdge(scroller.scrollTop, scrollOf(scroller, tops))
      setActive(starts[activeSection(tops, edge, scroller.clientHeight * HOLD)] ?? null)
    }
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      scroller.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [starts, layout])
  return active
}

/** Scrolls to where the section starting at `line` is the active one: its heading at the reader's
 *  top, or as near to it as the document's end allows. `starts` are all the sections' lines. */
function showSection(line: number, starts: number[]) {
  const scroller = document.getElementById('reader')
  if (!scroller || !blockElement(line)) return
  const [top] = offsetsOf(scroller, [line])
  const scroll = scrollOf(scroller, offsetsOf(scroller, starts))
  scroller.scrollTo({ top: scrollTopFor(top, scroll), behavior: 'smooth' })
}

/**
 * A grip on a column's right edge: dragging it calls `onDrag` with the pointer's distance from the
 * reader's left edge and the reader's width, letting go calls `onDone`, a double-click `onReset`.
 */
function Grip({ label, onDrag, onDone, onReset }: {
  label: string
  onDrag: (x: number, width: number) => void
  onDone: () => void
  onReset: () => void
}) {
  return (
    <div
      class="grip"
      role="separator"
      aria-orientation="vertical"
      title={`Drag to widen the ${label}; double-click for its default width`}
      onPointerDown={(ev) => {
        const scroller = document.getElementById('reader')
        if (!scroller || ev.button !== 0) return
        ev.preventDefault()
        // Followed on the window, so the drag goes on when the pointer runs ahead of the thin grip.
        document.body.classList.add('resizing')
        const left = scroller.getBoundingClientRect().left + scroller.clientLeft
        const move = (e: PointerEvent) => onDrag(e.clientX - left, scroller.clientWidth)
        const up = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          window.removeEventListener('pointercancel', up)
          document.body.classList.remove('resizing')
          onDone()
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
        window.addEventListener('pointercancel', up)
      }}
      onDblClick={onReset}
    />
  )
}

/** The reader's widths, the setters its grips use, and whether the contents fit beside the document. */
function useWidths() {
  const [widths, setWidths] = useState<Widths>(() => loadWidths())
  const [readerWidth, setReaderWidth] = useState<number | null>(null)
  useEffect(() => {
    const scroller = document.getElementById('reader')
    if (!scroller) return
    const measure = () => setReaderWidth(scroller.clientWidth)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const set = (which: keyof Widths, width: number) => setWidths((w) => ({ ...w, [which]: width }))
  // Saved on letting go rather than on every move; a reset is saved at once.
  const save = () => setWidths((w) => (saveWidths(w), w))
  const reset = (which: keyof Widths) =>
    setWidths((w) => {
      const next = { ...w, [which]: DEFAULT_WIDTHS[which] }
      saveWidths(next)
      return next
    })
  const narrow = readerWidth !== null && readerWidth > 0 && tooNarrowForToc(readerWidth, widths.toc)
  return { widths, set, save, reset, narrow }
}

function Toc({ entries, open, starts, active, grip }: {
  entries: TocEntry[]
  open: number[]
  starts: number[]
  active: number | null
  grip: ComponentChildren
}) {
  const counts = countBySection(entries, open)
  const base = Math.min(...entries.map((e) => e.level))
  return (
    <nav class="toc" aria-label="Contents">
      {grip}
      <div class="toctitle">Contents</div>
      {entries.map((e) => {
        const n = counts.get(e.line) ?? 0
        const section = sectionOf(starts, e.line) ?? e.line
        return (
          <a
            key={e.line}
            href={`#line-${e.line}`}
            class={`tocitem lvl${e.level - base}${section === active ? ' active' : ''}`}
            data-toc={e.line}
            onClick={(ev) => {
              ev.preventDefault()
              showSection(section, starts)
            }}
          >
            <span>{e.text}</span>
            {n > 0 && (
              <span class="toccount" title={`${n} open comment${n === 1 ? '' : 's'}`}>
                {n}
              </span>
            )}
          </a>
        )
      })}
    </nav>
  )
}

/** The first block still showing at the reader's top edge; null while scrolled to the very top. */
function topLine(scroller: HTMLElement, list: Block[]): number | null {
  if (scroller.scrollTop < 8) return null
  const top = scroller.getBoundingClientRect().top + 8
  for (const b of list) {
    const el = blockElement(b.line)
    if (el && el.getBoundingClientRect().bottom > top) return b.line
  }
  return null
}

export function Reader({ taskId, doc }: { taskId: string; doc: string }) {
  const [editing, setEditing] = useState<number | null>(null)
  const task = tasks.value.get(taskId)
  const { text, comments, error } = reader.value
  const list = readerBlocks.value

  const open = new Map<number, number>()
  const resolved = new Map<number, number>()
  for (const c of comments) {
    // A comment marks the block its line falls in: after a revision that may be inside a block.
    const line = blockAt(list, c.paragraphLine)?.line
    if (line === undefined) continue
    const counts = c.state === 'resolved' ? resolved : open
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }

  // A reloaded URL names the line it was scrolled to: go there once the blocks are drawn.
  useEffect(() => {
    const line = pendingLine.value
    if (line === null || !list.length) return
    pendingLine.value = null
    const target = blockAt(list, line)
    if (target) blockElement(target.line)?.scrollIntoView({ block: 'start' })
  }, [list])

  // The block at the top while scrolling goes into the URL, so a reload comes back to it.
  useEffect(() => {
    const scroller = document.getElementById('reader')
    if (!scroller) return
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => noteReaderLine(topLine(scroller, list)))
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [list])

  const entries = tocEntries(list)
  const openLines = comments.filter((c) => c.state !== 'resolved').map((c) => c.paragraphLine)
  // A document that is one section has none to tell apart, so nothing in it is highlighted.
  const starts = useMemo(() => {
    const all = sectionStarts(list)
    return all.length >= 2 ? all : []
  }, [list])
  const { widths, set, save, reset, narrow } = useWidths()
  const active = useActiveSection(starts, widths)
  const hasToc = entries.length >= 2
  // The document keeps the contents' room on its left only while they show.
  const left = hasToc && !narrow ? tocSpace(widths.toc) : 0

  return (
    <div
      id="reader"
      class={[hasToc && 'has-toc', narrow && 'narrow'].filter(Boolean).join(' ') || undefined}
      style={{ '--toc-w': `${widths.toc}px`, '--doc-w': `${widths.doc}px`, '--toc-space': `${tocSpace(widths.toc)}px` }}
    >
      {hasToc && (
        <Toc
          entries={entries}
          open={openLines}
          starts={starts}
          active={active}
          grip={<Grip label="contents" onDrag={(x) => set('toc', tocWidthAt(x))} onDone={save} onReset={() => reset('toc')} />}
        />
      )}
      <div class="doc">
        <Grip
          label="document"
          onDrag={(x, width) => set('doc', docWidthAt(x, width, left))}
          onDone={save}
          onReset={() => reset('doc')}
        />
        <div class="bar">
          <span class="hint">
            {task ? `${taskName(task)} / ${doc} · synced from worktree ${task.worktree}` : doc}
          </span>
          <button type="button" class="close" title="Close (Esc)" onClick={back}>
            ✕ Close
          </button>
        </div>
        {text !== null && !error && <p class="hint">Hover a paragraph, heading or diagram and press + to comment.</p>}
        {error && <p class="hint error">{error}</p>}
        {text === null && !error && <p class="hint">Loading {doc}…</p>}
        {list.map((b) => {
          // Open comments win: the block stays yellow until all of them are resolved, then turns green.
          const n = open.get(b.line) || resolved.get(b.line) || 0
          const mark = open.has(b.line) ? ' has' : resolved.has(b.line) ? ' resolved' : ''
          const kind = HEADINGS.has(b.tag) ? 'heading' : b.mermaid !== undefined ? 'diagram' : 'paragraph'
          const inSight = active !== null && sectionOf(starts, b.line) === active ? ' active' : ''
          return (
            <div key={b.line} class={`blk${mark}${inSight}`} data-blk={b.line}>
              <button
                type="button"
                class="add"
                title={`Comment on this ${kind} (line ${b.line})`}
                aria-label={`Comment on this ${kind} (line ${b.line})`}
                onClick={() => setEditing(b.line)}
              >
                +
              </button>
              {b.mermaid !== undefined ? (
                <div class="md">
                  <Mermaid source={b.mermaid} />
                </div>
              ) : (
                <div class="md" dangerouslySetInnerHTML={{ __html: b.html }} />
              )}
              {n > 0 && <span class="count">{n}</span>}
              {editing === b.line && (
                <CommentBox
                  onCancel={() => setEditing(null)}
                  onSave={async (value) => {
                    await postComment(taskId, doc, b.line, value, b.text)
                    setEditing(null)
                  }}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
