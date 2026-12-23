import { expect, it } from 'vitest'
import { formatPropertyValue } from './property_display'

it('limits summaries by grapheme and keeps scalar-only metadata separate from JSON', () => {
  expect(formatPropertyValue('👩‍💻apple', { maxLength: 4 })).toBe('👩‍💻...')
  expect(formatPropertyValue('hello', { maxLength: 2 })).toBe('..')
  expect(formatPropertyValue({ id: 'a' }, { scalarOnly: true })).toBe('')
  expect(formatPropertyValue(false, { scalarOnly: true })).toBe('false')
})

it('displays values even when JSON cannot provide text', () => {
  expect(formatPropertyValue(null)).toBe('')
  expect(formatPropertyValue(undefined)).toBe('')
  expect(formatPropertyValue(false)).toBe('false')
  expect(formatPropertyValue(123n)).toBe('123')
  expect(formatPropertyValue({ toJSON: () => undefined })).toBe('')
  expect(formatPropertyValue({ toJSON: () => 'ok' })).toBe('"ok"')
  expect(formatPropertyValue({ toJSON: () => { throw Error('invalid') } })).toBe('[object Object]')
  const cycle = Object.create(null)
  cycle.self = cycle
  expect(formatPropertyValue(cycle)).toBe('[object Object]')
})
