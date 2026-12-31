import type { GridColumnDef, GridColumnState } from './grid_types'

export function visibleGridColumns<T extends Record<string, any>>(columns: GridColumnDef<T>[]): GridColumnDef<T>[] {
  const visible = columns.filter(column => !column.hidden)
  if (!visible.some(column => column.fixed || column.pinned)) return visible
  const pin = (column: GridColumnDef<T>) => column.pinned ?? (column.fixed ? 'left' : false)
  return [...visible.filter(c => pin(c) === 'left'), ...visible.filter(c => !pin(c)), ...visible.filter(c => pin(c) === 'right')]
}

export function gridColumnState<T extends Record<string, any>>(
  columns: GridColumnDef<T>[], visible?: GridColumnDef<T>[], widths?: readonly number[],
): GridColumnState[] {
  const measured = new Map(visible?.map((c, i) => [c.key, widths?.[i]]))
  return columns.map(column => ({
    key: column.key,
    width: measured.get(column.key) ?? column.width,
    hidden: column.hidden === true,
    pinned: column.pinned ?? (column.fixed ? 'left' : false),
    widthMode: column.widthMode ?? 'interactive',
  }))
}

export function applyGridColumnState<T extends Record<string, any>>(
  columns: GridColumnDef<T>[], state: GridColumnState[],
): GridColumnDef<T>[] {
  const byKey = new Map(state.map(entry => [entry.key, entry]))
  const order = new Map(state.map((entry, index) => [entry.key, index]))
  return columns.map(column => {
    const next = byKey.get(column.key)
    if (!next) return column
    const pinned = next.pinned ?? column.pinned ?? (column.fixed ? 'left' : false)
    const hasWidth = Object.prototype.hasOwnProperty.call(next, 'width')
    return {
      ...column,
      hidden: next.hidden ?? column.hidden,
      pinned,
      fixed: pinned === 'left' ? column.fixed : false,
      width: hasWidth ? next.width : column.width,
      widthMode: next.widthMode ?? column.widthMode,
    } as GridColumnDef<T>
  }).sort((left, right) => {
    const leftOrder = order.get(left.key)
    const rightOrder = order.get(right.key)
    if (leftOrder !== undefined && rightOrder !== undefined) return leftOrder - rightOrder
    if (leftOrder !== undefined) return -1
    if (rightOrder !== undefined) return 1
    return 0
  })
}

export const GRID_AUTO_FIT_MAX_WIDTH = 480

/** Use the same bounded sample for both flat and expanded tree rows. */
export function sampleGridRows<T>(items: T[]): T[] {
  const limit = 200
  if (items.length <= limit) return items
  const step = (items.length - 1) / (limit - 1)
  return Array.from({ length: limit }, (_, index) => items[Math.round(index * step)]!)
}
