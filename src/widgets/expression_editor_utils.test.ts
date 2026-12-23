import { expect, it } from 'vitest'
import { findTextRange, firstNonEmptyRange, readStringEnd, textForRange } from './expression_editor_utils'

it('preserves source columns across CRLF, blank lines and escaped quotes', () => {
  const expression = '  \r\n  费用 + 1'
  const range = findTextRange(expression, '费用')
  expect(range).toEqual({start:{line:1,column:2},end:{line:1,column:4}})
  expect(textForRange(expression, range)).toBe('费用')
  expect(firstNonEmptyRange(' \n\t')).toEqual({start:{line:0,column:0},end:{line:0,column:0}})
  const quoted = String.raw`"a\"b"`
  expect(readStringEnd(quoted + ' + qty', 0)).toBe(quoted.length)
})
