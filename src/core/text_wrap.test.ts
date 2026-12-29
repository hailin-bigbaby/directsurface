import { expect, it, vi } from 'vitest'
import { wrapMeasuredParagraph } from './text_wrap'
import { ellipsizeText } from './text_overflow'

it('keeps short Latin words, measured quantities and punctuation together inside Chinese UI hints', () => {
  const wrap = (text: string, width: number) => wrapMeasuredParagraph(text, width, s => s.length, 'word')
  expect(wrap('上下键定位，Enter 选择', 7)).toEqual(['上下键定位，','Enter','选择'])
  expect(wrap('剂量10 mg', 5)).toEqual(['剂量','10 mg'])
  expect(wrap('体温37.5℃', 5)).toEqual(['体温','37.5℃'])
  expect(wrap('检查结果，正常', 4)).toEqual(['检查结','果，正常'])
  expect(wrap('显示已选摘要', 5)).toEqual(['显示已选','摘要'])
  expect(wrap('ABCDEF', 3)).toEqual(['ABC','DEF'])
  expect(wrapMeasuredParagraph('甲乙Enter',3,s=>s.length,'preserve')).toEqual(['甲乙E','nte','r'])
})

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
