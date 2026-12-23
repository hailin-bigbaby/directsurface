import type { Offset, Rect } from './render_object'

type CompactRect = { x: number; y: number; w: number; h: number }

/** Closed edges, including the right and bottom edges of controls and handles. */
export function pointInRect(point: Offset, rect: Rect | CompactRect): boolean {
  const width = 'width' in rect ? rect.width : rect.w
  const height = 'height' in rect ? rect.height : rect.h
  return point.x >= rect.x && point.x <= rect.x + width &&
    point.y >= rect.y && point.y <= rect.y + height
}

/** Adjacent cells share an edge. Only the cell starting at that edge owns it. */
export function pointInHalfOpenRect(point: Offset, rect: Rect | CompactRect): boolean {
  const width = 'width' in rect ? rect.width : rect.w
  const height = 'height' in rect ? rect.height : rect.h
  return width > 0 && height > 0 &&
    point.x >= rect.x && point.x < rect.x + width &&
    point.y >= rect.y && point.y < rect.y + height
}

export function rectContainsRect(container: Rect, child: Rect): boolean {
  return child.x >= container.x && child.y >= container.y &&
    child.x + child.width <= container.x + container.width &&
    child.y + child.height <= container.y + container.height
}

/** Marquee selection and viewport culling include touching edges. */
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x &&
    a.y <= b.y + b.height && a.y + a.height >= b.y
}

/** Exclude touching edges. A zero-width anchor strictly inside a viewport still qualifies. */
export function rectsStrictlyIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y
}

/** Clamp each disjoint axis to zero, preserving the maximum origin. */
export function intersectRects(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }
}

/** For callers where a clipped-out region has no target. */
export function intersectRectsOrNull(a: Rect, b: Rect): Rect | null {
  const clip = intersectRects(a, b)
  return clip.width <= 0 || clip.height <= 0 ? null : clip
}

export function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  const right = Math.max(a.x + a.width, b.x + b.width)
  const bottom = Math.max(a.y + a.height, b.y + b.height)
  return { x, y, width: right - x, height: bottom - y }
}

export function insetRect(rect: Rect, inset: number): Rect {
  return {
    x: rect.x + inset,
    y: rect.y + inset,
    width: Math.max(0, rect.width - inset * 2),
    height: Math.max(0, rect.height - inset * 2),
  }
}
