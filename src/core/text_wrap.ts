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
      end = wordBreak(start, end)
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

  function wordBreak(from: number, limit: number): number {
    const at = (i: number) => text.slice(offsets[i], offsets[i + 1])
    const token = (i: number) => {
      const c = at(i)
      if (/^[a-zA-Z0-9_]/.test(c)) return true
      if (/^[.\-/:]$/.test(c) && i > 0 && i + 1 < last)
        return /[a-zA-Z0-9]/.test(at(i-1)) && /[a-zA-Z0-9]/.test(at(i+1))
      return false
    }
    // Search backwards for a legal boundary. Only split an oversized word
    // when it cannot start on a fresh line. Keep grapheme offsets intact.
    let fallback = limit
    const units = /^(?:mmHg|mmol\/L|mg|mL|ml|kg|cm|mm|g|L|px|%|℃|岁|年|月|日|时|分|秒|天|次|片|粒|毫克|米|升|元)(?![a-zA-Z])/
    for (let i = limit; i > from; --i) {
      const left = at(i-1), right = at(i)
      if (/^[（【《「『“‘(\[]$/.test(left) || /^[，。！？；：、）》】」』”’％%℃°,.!?:;)\]]$/.test(right)) continue
      if (token(i-1) && token(i)) continue
      if (/^[0-9\s]$/.test(left)) {
        let n = i
        while (n > from && isWhitespace(n-1)) --n
        if (n > from && /^[0-9]$/.test(at(n-1)) &&
            units.test(text.slice(offsets[i], offsets[i]! + 16).trimStart())) continue
      }
      if (i === last-1 && i > from+1 && /[\u3400-\u9fff]/.test(right)) {
        if (measureText(text.slice(offsets[i-1])) <= maxWidth) {
          fallback = i
          continue
        }
      }
      return i
    }
    return fallback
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
