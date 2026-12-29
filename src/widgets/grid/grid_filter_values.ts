import type { GridColumnDef } from './grid_types'
import { gridFilterComparableValue } from './grid_filter_condition'

const objectIds = new WeakMap<object, number>()
let nextIdentity = 1

// ES2022 declarations predate non-registered symbols as weak keys. Probe the
// runtime once; never box the symbol (a new wrapper would change its identity).
const weakSymbols = (() => {
  const ids = new WeakMap<object, number>() as unknown as {
    get(key: symbol): number | undefined
    set(key: symbol, value: number): void
  }
  try {
    ids.set(Symbol(), 0)
    return ids
  } catch { return undefined }
})()

export function createGridSymbolFallback(): Map<symbol, number> | undefined {
  return weakSymbols ? undefined : new Map()
}

export function gridFilterValueKey(value: unknown, blank = value == null || value === '', fallback?: Map<symbol, number>): string {
  if (blank) return 'blank:'
  if (typeof value === 'string') return `string:${value}`
  if (typeof value === 'number') return `number:${String(value)}`
  if (typeof value === 'boolean') return `boolean:${value}`
  if (typeof value === 'bigint') return `bigint:${value}`
  if (typeof value === 'undefined') return 'undefined:'
  if (typeof value === 'symbol') {
    const registered = Symbol.keyFor(value)
    if (registered !== undefined) return `symbol:registered:${registered}`
    const ids = weakSymbols ?? fallback
    if (!ids) throw new Error('Local symbol keys require a grid scope on this runtime')
    let id = ids.get(value)
    if (id === undefined) ids.set(value, id = nextIdentity++)
    return `symbol:${id}`
  }
  if ((typeof value === 'object' && value !== null) || typeof value === 'function') {
    const serialized = canonicalValue(value, new Set<object>())
    if (serialized !== null) return `object:${serialized}`
    return `object:${identityForObject(value as object)}`
  }
  return `${typeof value}:${String(value)}`
}

export function sameGridFilterValue(
  left: unknown,
  right: unknown,
  column: GridColumnDef,
): boolean {
  const leftBlank = left == null || left === ''
  const rightBlank = right == null || right === ''
  if (leftBlank || rightBlank) return leftBlank && rightBlank
  if (typeof left === 'symbol' || typeof right === 'symbol') return left === right
  if (column.type === 'number' || column.type === 'date' || column.type === 'time') {
    const leftComparable = gridFilterComparableValue(column, left)
    const rightComparable = gridFilterComparableValue(column, right)
    if (leftComparable !== null && rightComparable !== null) {
      return leftComparable === rightComparable
    }
  }
  return Object.is(left, right) || gridFilterValueKey(left, false) === gridFilterValueKey(right, false)
}

export function gridFilterValueKeyForColumn(
  value: unknown,
  column: GridColumnDef,
  blank = value == null || value === '',
  fallback?: Map<symbol, number>,
): string {
  if (blank) return 'blank:'
  if (column.type === 'number' || column.type === 'date' || column.type === 'time') {
    const comparable = gridFilterComparableValue(column, value)
    if (comparable !== null) {
      const prefix = column.type === 'number'
        ? 'number'
        : column.type === 'date' ? 'date' : 'time'
      return `${prefix}:${String(comparable)}`
    }
  }
  return gridFilterValueKey(value, false, fallback)
}

function canonicalValue(value: unknown, ancestors: Set<object>): string | null {
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') return `number:${String(value)}`
  if (typeof value === 'boolean') return `boolean:${value}`
  if (typeof value === 'bigint') return `bigint:${value}`
  if (typeof value === 'undefined') return 'undefined'
  if (typeof value === 'symbol' || typeof value === 'function') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'date:invalid' : `date:${value.getTime()}`
  if (typeof value !== 'object') return `${typeof value}:${String(value)}`
  if (ancestors.has(value)) return null
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      const parts: string[] = []
      for (const item of value) {
        const serialized = canonicalValue(item, ancestors)
        if (serialized === null) return null
        parts.push(serialized)
      }
      return `[${parts.join(',')}]`
    }
    const parts: string[] = []
    for (const key of Object.keys(value).sort()) {
      const serialized = canonicalValue((value as Record<string, unknown>)[key], ancestors)
      if (serialized === null) return null
      parts.push(`${JSON.stringify(key)}:${serialized}`)
    }
    return `{${parts.join(',')}}`
  } finally {
    ancestors.delete(value)
  }
}

function identityForObject(value: object): number {
  const existing = objectIds.get(value)
  if (existing !== undefined) return existing
  const identity = nextIdentity++
  objectIds.set(value, identity)
  return identity
}
