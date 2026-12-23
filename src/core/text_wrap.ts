import { graphemeBoundaries } from './grapheme'

/** Wrap one paragraph. Measure whole candidate runs to retain kerning and shaping. */
export function wrapMeasuredParagraph(
  text: string,
  maxWidth: number,
  measureText: (text: string) => number,
  mode: 'word' | 'preserve' | 'skip-overflow-space',
): string[] {
  if (!text) return ['']
  const offsets = graphemeBoundaries(text)
  const last = offsets.length - 1
  const lines: string[] = []
  let start = 0
  while (start < last) {
    let end = maxWidth <= 0 ? start + 1 : Math.max(start + 1, fitMeasuredGraphemeEnd(text, offsets, start, maxWidth, measureText))
    if (end === last) {
      lines.push(text.slice(offsets[start]))
      break
    }
    if (mode === 'word' && maxWidth > 0) {
      const space = lastWhitespaceIndex(start, end)
      if (space > start) end = space
      while (end > start && isWhitespace(end - 1)) end--
      lines.push(text.slice(offsets[start], offsets[end]))
      while (end < last && isWhitespace(end)) end++
    } else {
      lines.push(text.slice(offsets[start], offsets[end]))
      if (mode === 'skip-overflow-space' && text.slice(offsets[end], offsets[end + 1]) === ' ') {
        end++
        if (end === last) lines.push('')
      }
    }
    start = end
  }
  return lines

  function lastWhitespaceIndex(start: number, end: number): number {
    for (let index = end - 1; index > start; index--) {
      if (isWhitespace(index)) return index
    }
    return -1
  }

  function isWhitespace(index: number): boolean {
    return /^\s+$/u.test(text.slice(offsets[index], offsets[index + 1]))
  }
}

/** Index into grapheme boundaries. Returns start when even the first cluster cannot fit. */
export function fitMeasuredGraphemeEnd(
  text: string,
  offsets: readonly number[],
  start: number,
  maxWidth: number,
  measureText: (text: string) => number,
): number {
  const last = offsets.length - 1
  const firstEnd = Math.min(last, start + 1)
  if (measureText(text.slice(offsets[start], offsets[firstEnd])) > maxWidth) return start
  if (firstEnd >= last) return firstEnd

  let best = firstEnd
  let high = last
  let span = 2
  while (best < last) {
    const end = Math.min(last, start + span)
    if (measureText(text.slice(offsets[start], offsets[end])) <= maxWidth) {
      best = end
      if (end >= last) return end
      span *= 2
      continue
    }
    high = end - 1
    break
  }

  let low = best + 1
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidate = text.slice(offsets[start], offsets[mid])
    if (measureText(candidate) <= maxWidth) {
      best = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return best
}
