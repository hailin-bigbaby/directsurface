export function previousGraphemeBoundary(text: string, offset: number): number {
  const clampedOffset = Math.max(0, Math.min(text.length, Math.floor(offset)))
  const boundaries = graphemeBoundaries(text)
  let previous = 0
  for (const boundary of boundaries) {
    if (boundary >= clampedOffset) break
    previous = boundary
  }
  return previous
}

export function nextGraphemeBoundary(text: string, offset: number): number {
  const clampedOffset = Math.max(0, Math.min(text.length, Math.floor(offset)))
  for (const boundary of graphemeBoundaries(text)) {
    if (boundary > clampedOffset) return boundary
  }
  return text.length
}

export function isGraphemeBoundary(text: string, offset: number): boolean {
  const clampedOffset = Math.max(0, Math.min(text.length, Math.floor(offset)))
  return graphemeBoundaries(text).includes(clampedOffset)
}

interface GraphemeSegmenter {
  segment(value: string): Iterable<{ index: number }>
}

type GraphemeSegmenterConstructor = new (
  locales?: string | string[],
  options?: { granularity: 'grapheme' },
) => GraphemeSegmenter

let cachedSegmenterConstructor: GraphemeSegmenterConstructor | undefined
let cachedGraphemeSegmenter: GraphemeSegmenter | undefined

export function graphemeBoundaries(text: string): number[] {
  const Segmenter = typeof Intl === 'undefined'
    ? undefined
    : (Intl as typeof Intl & {
      Segmenter?: GraphemeSegmenterConstructor
    }).Segmenter
  if (Segmenter) {
    if (cachedSegmenterConstructor !== Segmenter || !cachedGraphemeSegmenter) {
      cachedSegmenterConstructor = Segmenter
      cachedGraphemeSegmenter = new Segmenter(undefined, { granularity: 'grapheme' })
    }
    const boundaries = [0]
    const segments = cachedGraphemeSegmenter.segment(text)
    for (const segment of segments) {
      if (segment.index > 0) boundaries.push(segment.index)
    }
    if (boundaries[boundaries.length - 1] !== text.length) boundaries.push(text.length)
    return boundaries
  }
  return fallbackGraphemeBoundaries(text)
}

function fallbackGraphemeBoundaries(text: string): number[] {
  const boundaries = [0]
  let clusterStart = 0
  let offset = 0
  let previousCodePoint = -1
  let regionalIndicatorCount = 0
  while (offset < text.length) {
    const codePoint = text.codePointAt(offset)!
    const shouldJoin = offset > clusterStart && (
      (previousCodePoint === 0x0d && codePoint === 0x0a) ||
      codePoint === 0x200d ||
      previousCodePoint === 0x200d ||
      isGraphemeExtend(codePoint) ||
      (isRegionalIndicator(codePoint) && regionalIndicatorCount % 2 === 1)
    )
    if (!shouldJoin && offset > clusterStart) {
      boundaries.push(offset)
      clusterStart = offset
      regionalIndicatorCount = 0
    }
    if (isRegionalIndicator(codePoint)) regionalIndicatorCount += 1
    else if (!isGraphemeExtend(codePoint) && codePoint !== 0x200d) regionalIndicatorCount = 0
    previousCodePoint = codePoint
    offset += codePoint > 0xffff ? 2 : 1
  }
  if (boundaries[boundaries.length - 1] !== text.length) boundaries.push(text.length)
  return boundaries
}

function isGraphemeExtend(codePoint: number): boolean {
  return isCombiningMark(codePoint) ||
    (codePoint >= 0xfe00 && codePoint <= 0xfe0f) ||
    (codePoint >= 0xe0100 && codePoint <= 0xe01ef) ||
    (codePoint >= 0x1f3fb && codePoint <= 0x1f3ff) ||
    (codePoint >= 0xe0020 && codePoint <= 0xe007f)
}

function isCombiningMark(codePoint: number): boolean {
  return /\p{Mark}/u.test(String.fromCodePoint(codePoint))
}

function isRegionalIndicator(codePoint: number): boolean {
  return codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff
}

export function snapColumnToGraphemeBoundary(text: string, column: number): number {
  const clamped = Math.max(0, Math.min(text.length, Math.floor(column)))
  if (isGraphemeBoundary(text, clamped)) return clamped
  const previous = previousGraphemeBoundary(text, clamped)
  const next = nextGraphemeBoundary(text, clamped)
  return clamped - previous <= next - clamped ? previous : next
}
