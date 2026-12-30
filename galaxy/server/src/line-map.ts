// Where each line of a document's old text went in its new text, so comments follow their
// paragraph across revisions. A line diff (LCS) over the lines that differ; no dependency.
//
// Every target is a non-blank line of the new text: a comment lands on a block start or inside a
// block, never on the blank line between two blocks.

/** Where an old line went: its new line (from 1), and whether its text was deleted outright. */
export type LineTarget = { line: number; removed: boolean }

/** Largest middle part (old lines × new lines that differ) the LCS runs on; beyond it every
 *  changed line goes to the first changed new line. */
export const MAX_LCS_CELLS = 4_000_000

const blank = (line: string) => line.trim() === ''

/**
 * Maps each old line to a new line:
 * - an unchanged line keeps its text, at its new number;
 * - a line in a changed hunk goes to the first non-blank line of the hunk's replacement;
 * - a line in a pure deletion (or one replaced only by blank lines) goes to the next non-blank line
 *   after it, `removed: true`; with nothing after it, to the first line of the last paragraph.
 */
export function lineMap(old: string, next: string): (oldLine: number) => LineTarget {
  const a = old.split(/\r?\n/)
  const b = next.split(/\r?\n/)
  const n = a.length
  const m = b.length

  // Common prefix and suffix, then the LCS over the middle.
  let prefix = 0
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++

  /** Matched [old index, new index] pairs, in order, 0-based. */
  const pairs: [number, number][] = []
  for (let i = 0; i < prefix; i++) pairs.push([i, i])
  const midA = a.slice(prefix, n - suffix)
  const midB = b.slice(prefix, m - suffix)
  if (midA.length * midB.length <= MAX_LCS_CELLS) {
    for (const [i, j] of lcs(midA, midB)) pairs.push([prefix + i, prefix + j])
  }
  for (let k = suffix; k > 0; k--) pairs.push([n - k, m - k])

  /** The first non-blank new line at or after index j (0-based), or -1. */
  const nonBlankFrom = (j: number) => {
    for (let k = j; k < m; k++) if (!blank(b[k]!)) return k
    return -1
  }
  // The first line of the last paragraph: the last non-blank line, back to the blank line before it.
  let lastStart = m - 1
  while (lastStart > 0 && blank(b[lastStart]!)) lastStart--
  while (lastStart > 0 && !blank(b[lastStart - 1]!)) lastStart--
  /** The next non-blank new line from index j, else the last paragraph; 1-based. */
  const forward = (j: number) => {
    const k = nonBlankFrom(j)
    return (k >= 0 ? k : lastStart) + 1
  }

  const targets: LineTarget[] = new Array(n)
  // Each gap between two matched pairs is a hunk: old lines a0+1..a1-1 replaced by new b0+1..b1-1.
  let [a0, b0] = [-1, -1]
  for (const [a1, b1] of [...pairs, [n, m] as [number, number]]) {
    if (a1 > a0 + 1) {
      let first = -1
      for (let k = b0 + 1; k < b1; k++) {
        if (!blank(b[k]!)) {
          first = k
          break
        }
      }
      const target: LineTarget = first >= 0 ? { line: first + 1, removed: false } : { line: forward(b1), removed: true }
      for (let i = a0 + 1; i < a1; i++) targets[i] = target
    }
    if (a1 < n) targets[a1] = { line: blank(b[b1]!) ? forward(b1) : b1 + 1, removed: false }
    ;[a0, b0] = [a1, b1]
  }

  return (oldLine) => targets[Math.min(Math.max(oldLine, 1), n) - 1]!
}

/** Longest common subsequence of two line lists: matched [i, j] index pairs, in order. */
function lcs(a: string[], b: string[]): [number, number][] {
  const n = a.length
  const m = b.length
  if (!n || !m) return []
  // len[i][j] = LCS length of a[i..] and b[j..]. min(n, m) ≤ 2,000 under MAX_LCS_CELLS, so 16 bits do.
  const w = m + 1
  const len = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!)
    }
  }
  const out: [number, number][] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push([i, j])
      i++
      j++
    } else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) i++
    else j++
  }
  return out
}
