import { truncateGraphemes } from './text_overflow'

/** Human-readable property text only. This is not a persistence format. */
export function formatPropertyValue(value: unknown, options?: { scalarOnly?: boolean; maxLength?: number }): string {
  const text = propertyText(value, options?.scalarOnly ?? false)
  const limit = options?.maxLength
  return limit === undefined || !Number.isFinite(limit) ? text : truncateGraphemes(text, Math.max(0, Math.floor(limit)))
}

function propertyText(value: unknown, scalarOnly: boolean): string {
  if (scalarOnly && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return ''
  if (value == null) return ''
  if (typeof value !== 'object' && typeof value !== 'function') return String(value)
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    try {
      return String(value)
    } catch {
      // A circular object without a prototype need not support primitive conversion.
      return '[object Object]'
    }
  }
}
