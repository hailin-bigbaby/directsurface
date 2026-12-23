import type { GridCellRange } from './grid_types'

/** Normalize only the bounds. Callers retain the directional anchor and handle merges. */
export function normalizeGridRange(range: GridCellRange): GridCellRange {
  return {
    startRow: Math.min(range.startRow, range.endRow),
    startCol: Math.min(range.startCol, range.endCol),
    endRow: Math.max(range.startRow, range.endRow),
    endCol: Math.max(range.startCol, range.endCol),
  }
}
