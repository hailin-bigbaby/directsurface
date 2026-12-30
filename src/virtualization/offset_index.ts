/** Half-open intervals with a final end sentinel. Returns the item count past the end. */
export function indexAtOffset(starts: Float64Array, offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (starts[mid + 1]! <= offset) low = mid + 1
    else high = mid
  }
  return low
}
