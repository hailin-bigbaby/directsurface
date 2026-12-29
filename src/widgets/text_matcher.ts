interface NormalizedSearchText {
  value: string
  originalStarts: number[]
  originalEnds: number[]
}

export function normalizeSearchTextWithOffsets(text: string, caseSensitive?: boolean): NormalizedSearchText {
  const parts: string[] = []
  const originalStarts: number[] = []
  const originalEnds: number[] = []
  let offset = 0
  while (offset < text.length) {
    const codePoint = text.codePointAt(offset)!
    const character = String.fromCodePoint(codePoint)
    const end = offset + character.length
    const normalized = caseSensitive ? character : foldSearchCharacter(character)
    parts.push(normalized)
    for (let index = 0; index < normalized.length; index += 1) {
      originalStarts.push(offset)
      originalEnds.push(end)
    }
    offset = end
  }

  return { value: parts.join(''), originalStarts, originalEnds }
}

function foldSearchCharacter(character: string): string {
  return character.toLowerCase().replace(/\u03c2/g, '\u03c3')
}

export function normalizedOffsetAtOrAfter(source: NormalizedSearchText, originalOffset: number): number {
  let low = 0
  let high = source.originalStarts.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (source.originalStarts[middle]! < originalOffset) low = middle + 1
    else high = middle
  }
  return low
}

export function originalRangeForNormalizedMatch(
  source: NormalizedSearchText,
  normalizedStart: number,
  normalizedLength: number,
): { start: number; end: number } | null {
  if (normalizedLength <= 0 || normalizedStart < 0) return null
  const normalizedEnd = normalizedStart + normalizedLength - 1
  const start = source.originalStarts[normalizedStart]
  const end = source.originalEnds[normalizedEnd]
  if (start === undefined || end === undefined) return null
  return { start, end }
}

export interface MatchSpan { start: number; end: number }

/** All offsets refer to the original UTF-16 source, even for expanding case folds. */
export function textMatcher(query: string, caseSensitive = false) {
  const needle = normalizeSearchTextWithOffsets(query, caseSensitive).value
  return (text: string, options: { startColumn?: number; endColumn?: number } = {}, limit = Infinity) => {
    if (!needle || !text || limit <= 0) return []
    const visibleStart = Math.max(0, Math.min(text.length, Math.floor(options.startColumn ?? 0)))
    const visibleEnd = Math.max(visibleStart, Math.min(text.length, Math.ceil(options.endColumn ?? text.length)))
    // For common lines where folding preserves UTF-16 length there is no
    // offset table to build. Keep the original scalar mapping for surrogates.
    const folded = caseSensitive ? text : foldSearchCharacter(text)
    const source = folded.length === text.length && !/[\uD800-\uDFFF]/.test(text)
      ? undefined : normalizeSearchTextWithOffsets(text, caseSensitive)
    const matches: MatchSpan[] = []
    let start = 0
    let lastRangeKey = ''
    while (start <= folded.length - needle.length) {
      const localColumn = folded.indexOf(needle, start)
      if (localColumn < 0) break
      start = localColumn + Math.max(1, needle.length)
      const range = source ? originalRangeForNormalizedMatch(source, localColumn, needle.length)
        : { start: localColumn, end: localColumn + needle.length }
      if (!range || range.end <= visibleStart || range.start >= visibleEnd) continue
      const rangeKey = `${range.start}:${range.end}`
      if (rangeKey === lastRangeKey) continue
      lastRangeKey = rangeKey
      matches.push(range)
      if (matches.length >= limit) break
    }
    return matches
  }
}

export function createSearchSnippet(text: string, start: number, end: number): string {
  const head = Math.max(0, start - 18)
  const tail = Math.min(text.length, end + 18)
  const prefix = head > 0 ? '...' : ''
  const suffix = tail < text.length ? '...' : ''
  return `${prefix}${text.slice(head, tail)}${suffix}`.trim()
}
