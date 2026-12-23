import { expect, it, vi } from 'vitest'
import { wrapMeasuredParagraph } from './text_wrap'
import { ellipsizeText } from './text_overflow'

it('keeps whole graphemes even if a single one exceeds the line width', () => {
  for (const cluster of ['👩‍💻', '🇨🇳', 'e\u0301', '👍🏽']) {
    for (const mode of ['word', 'preserve', 'skip-overflow-space'] as const) {
      expect(wrapMeasuredParagraph(cluster + 'x', 1, s => s.length, mode)).toEqual([cluster, 'x'])
    }
    expect(ellipsizeText(cluster + 'abcd', 4, s => Array.from(s).length)).toBe('...')
  }
})

it('preserves the individual whitespace policies and measures shaped runs', () => {
  const width = (s: string) => s.length
  expect(wrapMeasuredParagraph('ab cd', 4, width, 'word')).toEqual(['ab', 'cd'])
  expect(wrapMeasuredParagraph('ab cd', 2, width, 'preserve')).toEqual(['ab', ' c', 'd'])
  expect(wrapMeasuredParagraph('ab cd', 2, width, 'skip-overflow-space')).toEqual(['ab', 'cd'])
  expect(wrapMeasuredParagraph('ab ', 2, width, 'skip-overflow-space')).toEqual(['ab', ''])
  expect(wrapMeasuredParagraph('fix', 1, s => s === 'fi' ? 1 : s.length, 'preserve')).toEqual(['fi', 'x'])
  const measure = vi.fn(width)
  expect(ellipsizeText('x'.repeat(2048), 20, measure)).toBe('x'.repeat(17) + '...')
  expect(measure.mock.calls.length).toBeLessThan(20)
})
