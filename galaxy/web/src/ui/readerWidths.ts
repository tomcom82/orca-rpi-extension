// The widths of the reader's contents column and document column. Each column has a grip on its
// right edge to drag; a double-click on a grip puts that column back to its default. The widths are
// kept in localStorage, so every document and every reload opens with them.

export type Widths = { toc: number; doc: number }

export const DEFAULT_WIDTHS: Widths = { toc: 240, doc: 860 }
export const LIMITS: Record<keyof Widths, [number, number]> = { toc: [160, 420], doc: [560, 1600] }
/** The contents column's left margin, and the gap between it and the document. */
export const TOC_MARGIN = 16
export const TOC_GAP = 14
const KEY = 'galaxy.reader.widths'

export function clampWidth(which: keyof Widths, width: number): number {
  const [min, max] = LIMITS[which]
  return Math.round(Math.min(max, Math.max(min, width)))
}

/** The widths kept in localStorage, each within its limits; the default for one missing or broken. */
export function loadWidths(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Widths {
  let kept: Partial<Record<keyof Widths, unknown>> = {}
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(KEY) ?? '{}')
    if (parsed && typeof parsed === 'object') kept = parsed
  } catch {
    // Unreadable or no storage: the defaults.
  }
  const pick = (which: keyof Widths) => {
    const v = kept[which]
    return typeof v === 'number' && Number.isFinite(v) ? clampWidth(which, v) : DEFAULT_WIDTHS[which]
  }
  return { toc: pick('toc'), doc: pick('doc') }
}

export function saveWidths(widths: Widths, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(KEY, JSON.stringify(widths))
  } catch {
    // Storage full or switched off: the widths last until the page reloads.
  }
}

/** The room the contents column takes left of the document: margin, column and gap. */
export function tocSpace(toc: number): number {
  return TOC_MARGIN + toc + TOC_GAP
}

/** Whether the reader is too narrow for the contents beside a document of its smallest width. */
export function tooNarrowForToc(readerWidth: number, toc: number): boolean {
  return readerWidth < tocSpace(toc) + LIMITS.doc[0]
}

/** The contents width that puts its right edge at `x`, measured from the reader's left edge. */
export function tocWidthAt(x: number): number {
  return clampWidth('toc', x - TOC_MARGIN)
}

/**
 * The document width that puts its right edge at `x`, measured from the reader's left edge, in a
 * reader `width` wide with `left` kept free for the contents. The document is centred while that
 * leaves the contents their room (style.css), so its edge moves half as fast as its width there.
 */
export function docWidthAt(x: number, width: number, left: number): number {
  const centred = 2 * x - width
  return clampWidth('doc', (width - centred) / 2 >= left ? centred : x - left)
}
