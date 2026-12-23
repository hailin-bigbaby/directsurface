import { expect, it, vi } from 'vitest'
import { graphemeBoundaries, hitTestGrapheme, isGraphemeBoundary, nextGraphemeBoundary, previousGraphemeBoundary } from './grapheme'

it('queries adjacent clusters without iterating a long string', () => {
  const text = 'x'.repeat(200_000) + '👩‍💻'
  const iterator = vi.fn(() => { throw Error('unexpected full scan') })
  const segment = Intl.Segmenter.prototype.segment
  const spy = vi.spyOn(Intl.Segmenter.prototype, 'segment').mockImplementation(function (this: Intl.Segmenter, input) {
    const segments = segment.call(this, input)
    Object.defineProperty(segments, Symbol.iterator, { value: iterator })
    return segments
  })
  try {
    expect(previousGraphemeBoundary(text, text.length)).toBe(200_000)
    expect(nextGraphemeBoundary(text, 200_001)).toBe(text.length)
    expect(isGraphemeBoundary(text, 200_002)).toBe(false)
    expect(hitTestGrapheme(text, 200_004, end => end)).toEqual({ caret: text.length, character: 200_000 })
    expect(iterator).not.toHaveBeenCalled()
  } finally { spy.mockRestore() }
})

it('matches full segmentation at every UTF-16 offset including surrogate pairs and combining marks', () => {
  const text = '甲a\u0301🇨🇳👩‍💻👍🏽\r\n乙'
  const boundaries = graphemeBoundaries(text)
  for (let i = 0; i <= text.length; i++) {
    expect(isGraphemeBoundary(text, i)).toBe(boundaries.includes(i))
    expect(previousGraphemeBoundary(text, i)).toBe(boundaries.filter(b => b < i).at(-1) ?? 0)
    expect(nextGraphemeBoundary(text, i)).toBe(boundaries.find(b => b > i) ?? text.length)
  }
})

it.each([true, false])('measures only complete clusters with Intl.Segmenter enabled=%s', enabled => {
  const text = '甲e\u0301👩‍💻🇨🇳B'
  const edges = [0, 1, 3, 8, 12, 13]
  const widths = [0, 12, 19, 33, 42, 50]
  const hit = (x: number) => hitTestGrapheme(text, x, end => {
    expect(edges).toContain(end)
    return widths[edges.indexOf(end)]!
  })
  if (!enabled) vi.stubGlobal('Intl', undefined)
  try {
    for (let i = 0; i < edges.length - 1; i++) {
      const start = edges[i]!
      const middle = (widths[i]! + widths[i + 1]!) / 2
      expect(hit(widths[i]!)).toEqual({ caret: start, character: start })
      expect(hit(middle - 0.1)).toEqual({ caret: start, character: start })
      expect(hit(middle)).toEqual({ caret: edges[i + 1], character: start })
    }
    expect(hit(-1)).toEqual({ caret: 0, character: null })
    expect(hit(50)).toEqual({ caret: text.length, character: null })
  } finally {
    if (!enabled) vi.unstubAllGlobals()
  }
})
