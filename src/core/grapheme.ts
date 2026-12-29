export function previousGraphemeBoundary(text: string, offset: number): number {
  const clampedOffset = Math.max(0, Math.min(text.length, Math.floor(offset)))
  if (clampedOffset === 0) return 0
  const part = graphemeSegmenter()?.segment(text).containing?.(clampedOffset - 1)
  if (part) return part.index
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
  if (clampedOffset === text.length) return text.length
  const part = graphemeSegmenter()?.segment(text).containing?.(clampedOffset)
  if (part) return part.index + part.segment.length
  for (const boundary of graphemeBoundaries(text)) {
    if (boundary > clampedOffset) return boundary
  }
  return text.length
}

export function isGraphemeBoundary(text: string, offset: number): boolean {
  const clampedOffset = Math.max(0, Math.min(text.length, Math.floor(offset)))
  if (clampedOffset === 0 || clampedOffset === text.length) return true
  const part = graphemeSegmenter()?.segment(text).containing?.(clampedOffset)
  if (part) return part.index === clampedOffset
  return graphemeBoundaries(text).includes(clampedOffset)
}

interface GraphemeSegmenter {
  segment(value: string): Iterable<{ index: number }> & {
    containing?(index: number): { index: number; segment: string } | undefined
  }
}

type GraphemeSegmenterConstructor = new (
  locales?: string | string[],
  options?: { granularity: 'grapheme' },
) => GraphemeSegmenter

let cachedSegmenterConstructor: GraphemeSegmenterConstructor | undefined
let cachedGraphemeSegmenter: GraphemeSegmenter | undefined

function graphemeSegmenter(): GraphemeSegmenter | undefined {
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
    return cachedGraphemeSegmenter
  }
}

export function graphemeBoundaries(text: string): number[] {
  const segments = graphemeSegmenter()?.segment(text)
  if (segments) {
    const boundaries = [0]
    for (const segment of segments) {
      if (segment.index > 0) boundaries.push(segment.index)
    }
    if (boundaries[boundaries.length - 1] !== text.length) boundaries.push(text.length)
    return boundaries
  }
  return fallbackGraphemeBoundaries(text)
}

/** Sparse UTF-16 boundaries for long-line virtualization. Never split an extended grapheme. */
export function graphemeChunkBoundaries(text: string, stride: number): number[] {
  if (!Number.isSafeInteger(stride) || stride < 1) throw new RangeError('Invalid grapheme chunk size')
  const spans = graphemeSegmenter()?.segment(text)
  if (!spans) return fallbackGraphemeBoundaries(text, stride)
  const starts = [0]
  if (spans.containing) {
    for (let at = 0; at < text.length;) {
      if (text.length - at <= stride) break
      const cluster = spans.containing(at + stride - 1)
      if (!cluster) break
      at = cluster.index + cluster.segment.length
      starts.push(at)
    }
  } else {
    for (const { index } of spans) if (index - starts[starts.length - 1]! >= stride) starts.push(index)
  }
  if (starts[starts.length - 1] !== text.length) starts.push(text.length)
  return starts
}

function fallbackGraphemeBoundaries(text: string, stride = 1): number[] {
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
      if (offset - boundaries[boundaries.length - 1]! >= stride) boundaries.push(offset)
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

/** Search measured prefixes of a logical line. Offsets stay in the original UTF-16 text. */
export function hitTestGrapheme(text: string, x: number, widthAt: (end: number) => number) {
  if (!text || x < 0) return { caret: 0, character: null }
  const width = widthAt(text.length)
  if (x >= width) return { caret: text.length, character: null }

  const segments = graphemeSegmenter()?.segment(text)
  // Avoid materializing an entire long line for every drag event when random access is available.
  const offsets = segments?.containing ? undefined : graphemeBoundaries(text)
  let low = 0
  let high = offsets ? offsets.length - 1 : text.length
  let left = 0
  let right = width
  while (high - low > 1) {
    const mid = (low + high) >>> 1
    const cluster = segments?.containing?.(mid)
    const edge = cluster ? (cluster.index === low ? low + cluster.segment.length : cluster.index) : mid
    if (edge === high) break
    const advance = widthAt(offsets ? offsets[edge]! : edge)
    if (advance > x) {
      high = edge
      right = advance
    } else {
      low = edge
      left = advance
    }
  }
  const start = offsets ? offsets[low]! : low
  const end = offsets ? offsets[high]! : high
  return { caret: x - left < right - x ? start : end, character: start }
}
