import { graphemeBoundaries } from './grapheme'

export function ellipsizeText(
  text: string,
  maxWidth: number,
  measureText: (text: string) => number,
): string {
  if (!text || maxWidth <= 0) return ''
  if (measureText(text) <= maxWidth) return text

  const ellipsis = '...'
  if (measureText(ellipsis) > maxWidth) return ''

  const offsets = graphemeBoundaries(text)
  let low = 0
  let high = offsets.length - 2
  let best = ''

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidate = `${text.slice(0, offsets[mid])}${ellipsis}`
    if (measureText(candidate) <= maxWidth) {
      best = candidate
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return best
}

/** A count limit for summaries that have no measured viewport. */
export function truncateGraphemes(text: string, limit: number, suffix = '...'): string {
  if (text.length <= limit) return text
  const offsets = graphemeBoundaries(text)
  if (offsets.length - 1 <= limit) return text
  const suffixOffsets = graphemeBoundaries(suffix)
  if (limit < suffixOffsets.length - 1) return suffix.slice(0, suffixOffsets[Math.max(0, limit)])
  const end = limit - (suffixOffsets.length - 1)
  return text.slice(0, offsets[end]) + suffix
}
