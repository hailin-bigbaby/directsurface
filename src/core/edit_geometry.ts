import { graphemeBoundaries } from './grapheme'
import { formatCanvasFont, TextMeasurer } from './text_measurer'

export type EditFont = { fontSize: number, fontFamily: string }
type Segment = { start: number, end: number, left: number, right: number }
const bidi = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/

// Read complete-line ranges in one layout pass. A transient mirror is used
// only on editing paths, never by the ordinary width or button paths.
function browserRanges(font: string, text: string, edges: number[]): number[] {
  if (typeof CanvasRenderingContext2D === 'undefined' || typeof document === 'undefined' || !document.body) return []
  const span = document.createElement('span')
  span.style.cssText = 'all:initial;position:fixed;left:0;top:0;visibility:hidden;white-space:pre;width:max-content;direction:ltr;unicode-bidi:isolate;pointer-events:none'
  span.style.font = font
  const node = document.createTextNode(text)
  span.appendChild(node)
  document.body.appendChild(span)
  try {
    const range = document.createRange()
    if (!range.getBoundingClientRect) return []
    const origin = span.getBoundingClientRect().left
    const out: number[] = []
    for (let i = 1; i < edges.length; i++) {
      const a = edges[i-1]!, b = edges[i]!
      range.setStart(node, a)
      range.setEnd(node, b)
      const r = range.getBoundingClientRect()
      const rtl = bidi.test(text.slice(a,b)) && !/[0-9٠-٩۰-۹]/.test(text.slice(a,b))
      out.push(a,b,(rtl ? r.right : r.left)-origin,(rtl ? r.left : r.right)-origin)
    }
    return out
  } finally { span.remove() }
}

export class EditGeometry {
  constructor(readonly segments: Segment[]) {}
  caret(index: number): number {
    const segment = this.segments.find(s => index < s.end)
    return segment?.left ?? this.segments[this.segments.length - 1]!.right
  }
  selection(start: number, end: number) {
    const boxes = this.segments.filter(s => s.start < end && s.end > start)
      .map(s => ({ left: Math.min(s.left, s.right), right: Math.max(s.left, s.right) }))
      .sort((a,b) => a.left-b.left)
    const merged: typeof boxes = []
    for (const box of boxes) {
      const prev = merged[merged.length-1]
      if (prev && box.left <= prev.right + 0.1) prev.right = Math.max(prev.right,box.right)
      else merged.push(box)
    }
    return merged
  }
  hit(x: number) {
    let caret = 0, distance = Infinity
    for (const s of this.segments) {
      const a = Math.abs(s.left-x), b = Math.abs(s.right-x)
      if (x >= Math.min(s.left,s.right) && x < Math.max(s.left,s.right))
        return { caret: a < b ? s.start : s.end, character: s.start }
      if (Math.min(a,b) < distance) {
        distance = Math.min(a,b)
        caret = a < b ? s.start : s.end
      }
    }
    return { caret, character: null }
  }
}

type Entry = { text: string, font: string, revision: number, width: number, geometry?: EditGeometry }
const last = new WeakMap<object, Entry>()

export function editGeometry(owner: object, text: string, style: EditFont | undefined, width: number, interior: boolean) {
  if (!style || !text || text.length > 4096 || width <= 0 || (!interior && !bidi.test(text))) return
  const font = formatCanvasFont(style.fontSize,style.fontFamily)
  const revision = TextMeasurer.revision
  const prev = last.get(owner)
  if (prev && prev.revision === revision && prev.font === font && prev.text === text &&
      prev.width === width) return prev.geometry
  const entry: Entry = {font,text,width,revision}
  last.set(owner,entry)
  const edges = graphemeBoundaries(text)
  const raw = browserRanges(font,text,edges)
  if (!raw.length || raw.length % 4 || raw[raw.length-3] !== text.length || !raw.every(Number.isFinite)) return
  let extent = 0
  const positions: Segment[] = []
  for (let i = 0; i < raw.length; i+=4) {
    const start = raw[i]!, end = raw[i+1]!, left = raw[i+2]!, right = raw[i+3]!
    if (start !== (i ? raw[i-3] : 0) || end <= start) return
    extent = Math.max(extent,left,right)
    positions.push({start,end,left,right})
  }
  if (!extent || Math.abs(extent-width) > Math.max(1, width*0.05)) return
  const scale = width/extent
  const segments: Segment[] = []
  let j = 0
  for (let i = 1; i < edges.length; i++) {
    const start = edges[i-1]!, end = edges[i]!
    while (positions[j]!.end <= start) j++
    const first = positions[j]!
    while (positions[j]!.end < end) j++
    const final = positions[j]!
    const at = (p: Segment, index: number) => (p.left + (p.right-p.left)*(index-p.start)/(p.end-p.start))*scale
    segments.push({start,end,left:at(first,start),right:at(final,end)})
  }
  return entry.geometry = new EditGeometry(segments)
}
