// The document reader over the galaxy: the rendered Markdown, one block per paragraph, heading or
// list item. Hovering a block shows `+`; a comment is saved at once against the block's first line.
// Blocks with open comments carry a yellow marker and their count; blocks whose comments are all
// resolved carry the same marker in the resolved chip's green. A table of contents beside the
// document lists its headings with the open comments under each, and follows the scroll.
import { useEffect, useState } from 'preact/hooks'
import { postComment } from '../api'
import type { Block } from '../markdown'
import { noteReaderLine } from '../router'
import { back, pendingLine, reader, readerBlocks, taskName, tasks } from '../state'
import { CommentBox } from './CommentBox'
import { Mermaid } from './Mermaid'

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

/** The block element of a comment's line, to scroll to. */
export function blockElement(line: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#reader [data-blk="${line}"]`)
}

/** A heading of the table of contents: its block line, level (h1 → 1) and text. */
export type TocEntry = { line: number; level: number; text: string }

/** The headings to list: h1–h3, in document order. */
export function tocEntries(list: Block[]): TocEntry[] {
  return list
    .filter((b) => /^h[1-3]$/.test(b.tag))
    .map((b) => ({ line: b.line, level: Number(b.tag[1]), text: b.text.trim() }))
    .filter((e) => e.text)
}

/** Per heading line, how many of `lines` fall in its section: from it up to the next heading. */
export function countBySection(entries: TocEntry[], lines: number[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const line of lines) {
    let owner: number | null = null
    for (const e of entries) if (e.line <= line) owner = e.line
    if (owner !== null) out.set(owner, (out.get(owner) ?? 0) + 1)
  }
  return out
}

function Toc({ entries, open }: { entries: TocEntry[]; open: number[] }) {
  const [active, setActive] = useState<number | null>(null)
  useEffect(() => {
    const scroller = document.getElementById('reader')
    if (!scroller) return
    // The current section: the last heading at or above a line just below the top edge.
    const update = () => {
      const top = scroller.getBoundingClientRect().top + 80
      let current: number | null = entries[0]?.line ?? null
      for (const e of entries) {
        const el = blockElement(e.line)
        if (el && el.getBoundingClientRect().top <= top) current = e.line
      }
      setActive(current)
    }
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    return () => scroller.removeEventListener('scroll', update)
  }, [entries])
  const counts = countBySection(entries, open)
  const base = Math.min(...entries.map((e) => e.level))
  return (
    <nav class="toc" aria-label="Contents">
      <div class="toctitle">Contents</div>
      {entries.map((e) => {
        const n = counts.get(e.line) ?? 0
        return (
          <a
            key={e.line}
            href={`#line-${e.line}`}
            class={`tocitem lvl${e.level - base}${active === e.line ? ' active' : ''}`}
            data-toc={e.line}
            onClick={(ev) => {
              ev.preventDefault()
              blockElement(e.line)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
    const counts = c.state === 'resolved' ? resolved : open
    counts.set(c.paragraphLine, (counts.get(c.paragraphLine) ?? 0) + 1)
  }

  // A reloaded URL names the line it was scrolled to: go there once the blocks are drawn.
  useEffect(() => {
    const line = pendingLine.value
    if (line === null || !list.length) return
    pendingLine.value = null
    const target = list.filter((b) => b.line <= line).pop()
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

  return (
    <div id="reader" class={entries.length >= 2 ? 'has-toc' : undefined}>
      {entries.length >= 2 && <Toc entries={entries} open={openLines} />}
      <div class="doc">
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
          return (
            <div key={b.line} class={`blk${mark}`} data-blk={b.line}>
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
                    await postComment(taskId, doc, b.line, value)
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
