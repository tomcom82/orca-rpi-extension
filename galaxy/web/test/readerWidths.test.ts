import { describe, expect, it } from 'vitest'
import { DEFAULT_WIDTHS, docWidthAt, loadWidths, saveWidths, tocWidthAt, tooNarrowForToc } from '../src/ui/readerWidths'

function memory(initial?: string) {
  let value = initial ?? null
  return {
    getItem: () => value,
    setItem: (_: string, v: string) => {
      value = v
    },
  }
}

describe('reader widths', () => {
  it('loads what was saved, and the defaults when nothing or something broken was', () => {
    const storage = memory()
    expect(loadWidths(storage)).toEqual(DEFAULT_WIDTHS)
    saveWidths({ toc: 300, doc: 1000 }, storage)
    expect(loadWidths(storage)).toEqual({ toc: 300, doc: 1000 })
    expect(loadWidths(memory('not json'))).toEqual(DEFAULT_WIDTHS)
    expect(loadWidths(memory('{"toc":"wide","doc":900}'))).toEqual({ toc: DEFAULT_WIDTHS.toc, doc: 900 })
    expect(loadWidths(undefined)).toEqual(DEFAULT_WIDTHS)
  })

  it('keeps a saved width within its limits', () => {
    expect(loadWidths(memory('{"toc":20,"doc":99999}'))).toEqual({ toc: 160, doc: 1600 })
  })

  it('survives storage that refuses to save', () => {
    const full = {
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(() => saveWidths(DEFAULT_WIDTHS, full)).not.toThrow()
  })

  it('puts the contents edge under the pointer', () => {
    expect(tocWidthAt(316)).toBe(300)
    expect(tocWidthAt(50)).toBe(160)
    expect(tocWidthAt(2000)).toBe(420)
  })

  it('puts the document edge under the pointer, centred while the contents keep their room', () => {
    // Reader 1200 wide, 270 kept for the contents.
    expect(docWidthAt(900, 1200, 270)).toBe(600) // centred: 300 to 900
    expect(docWidthAt(1000, 1200, 270)).toBe(730) // centred would start at 200: from 270 instead
    expect(docWidthAt(1100, 1200, 0)).toBe(1000) // no contents: centred, 100 to 1100
    expect(docWidthAt(700, 1200, 0)).toBe(560) // never narrower than 560
  })

  it('drops the contents when the narrowest document would not fit beside them', () => {
    expect(tooNarrowForToc(830, 240)).toBe(false) // 16 + 240 + 14 + 560
    expect(tooNarrowForToc(829, 240)).toBe(true)
    expect(tooNarrowForToc(900, 400)).toBe(true)
  })
})
