import { expect, it } from 'vitest'
import { normalizeGridRange } from './grid_range'

it('sorts both axes without mutating the anchor or expanding a single cell', () => {
  const drag = Object.freeze({ startRow: 8, startCol: 4, endRow: 2, endCol: 1 })
  expect(normalizeGridRange(drag)).toEqual({ startRow: 2, startCol: 1, endRow: 8, endCol: 4 })
  const cell = { startRow: 1, startCol: 2, endRow: 1, endCol: 2 }
  expect(normalizeGridRange(cell)).toEqual(cell)
})
