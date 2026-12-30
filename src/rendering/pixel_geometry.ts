// Pixel alignment is performed in device space, including the current translation.
// Rotated/skewed geometry is left intact instead of changing its shape by rounding vertices.
interface PixelAxis {
  scale: number
  translation: number
}

interface PixelAxes {
  x: PixelAxis
  y: PixelAxis
}

export function pixelAxes(ctx: CanvasRenderingContext2D): PixelAxes | null {
  const transform = typeof ctx.getTransform === 'function' ? ctx.getTransform() : undefined
  const a = transform?.a ?? 1
  const d = transform?.d ?? 1
  const e = transform?.e ?? 0
  const f = transform?.f ?? 0
  if ((transform?.b ?? 0) !== 0 || (transform?.c ?? 0) !== 0
    || !Number.isFinite(a) || !Number.isFinite(d) || !Number.isFinite(e) || !Number.isFinite(f)
    || a === 0 || d === 0) return null
  return { x: { scale: a, translation: e }, y: { scale: d, translation: f } }
}

function snap(value: number, axis: PixelAxis, phase = 0): number {
  return (Math.round(value * axis.scale + axis.translation - phase) + phase - axis.translation) / axis.scale
}

function strokePhase(width: number, axis: PixelAxis): number {
  const physicalWidth = width * Math.abs(axis.scale)
  return physicalWidth <= 1 || Math.round(physicalWidth) % 2 === 1 ? 0.5 : 0
}

export function snapPointToPixels(ctx: CanvasRenderingContext2D, x: number, y: number, axes = pixelAxes(ctx)): { x: number; y: number } {
  return axes ? { x: snap(x, axes.x), y: snap(y, axes.y) } : { x, y }
}

export function snapRectToPixels(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, axes = pixelAxes(ctx)) {
  if (!axes) return { x, y, w: Math.max(0, w), h: Math.max(0, h) }
  const left = snap(x, axes.x)
  const top = snap(y, axes.y)
  return { x: left, y: top, w: Math.max(0, snap(x + w, axes.x) - left), h: Math.max(0, snap(y + h, axes.y) - top) }
}

export function resolveFocusWidth(ctx: CanvasRenderingContext2D, width: number): number {
  const axes = pixelAxes(ctx)
  if (!axes || width <= 0) return width
  const scale = Math.min(Math.abs(axes.x.scale), Math.abs(axes.y.scale))
  return scale > 1 + 1e-6 ? Math.max(1, Math.round(width * scale)) / scale : width
}

export function resolveHairlineWidth(ctx: CanvasRenderingContext2D, width: number, axes = pixelAxes(ctx)): number {
  if (!Number.isFinite(width) || width <= 0) return width
  if (!axes) return width
  const scale = Math.min(Math.abs(axes.x.scale), Math.abs(axes.y.scale))
  return hairlineWidth(width, scale)
}

function hairlineWidth(width: number, scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return width
  // On Windows 125% / 150% fractional DPR, nominal 1px borders become blurry 1.25px / 1.5px strokes.
  // Snap thin strokes (<= 1px) to an exact integer physical pixel count so borders stay razor-sharp.
  if (width <= 1) {
    const physical = scale >= 1.75 ? Math.max(1, Math.round(width * scale)) : Math.max(1, Math.floor(width * scale))
    return physical / scale
  }
  return width
}

/** Snap the cross-axis thickness separately from the two ends of a separator.
 * The paint envelope (including hover feedback) is bounded by the supplied box. */
export function snapBoundaryToPixels(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  horizontal: boolean, thickness: number, position: number, axes = pixelAxes(ctx)) {
  if (!(w > 0 && h > 0 && thickness > 0) || !Number.isFinite(x + y + w + h + thickness + position)) return
  const rect = snapRectToPixels(ctx, x, y, w, h, axes)
  if (rect.w <= 0 || rect.h <= 0) return
  const extent = horizontal ? rect.h : rect.w
  const scale = axes && Math.abs(horizontal ? axes.y.scale : axes.x.scale)
  let size = thickness
  if (scale) size = thickness <= 1 ? hairlineWidth(thickness, scale) : Math.max(1, Math.round(thickness * scale)) / scale
  size = Math.min(extent, size)
  const start = horizontal ? rect.y : rect.x
  const ideal = (horizontal ? y : x) + position - start - size / 2
  const edge = start + Math.max(0, Math.min(extent - size, scale ? Math.round(ideal * scale) / scale : ideal))
  if (horizontal) {
    rect.y = edge
    rect.h = size
  } else {
    rect.x = edge
    rect.w = size
  }
  return rect
}

export function snapStrokeRectToPixels(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, width: number, axes = pixelAxes(ctx)) {
  if (!axes) return { x, y, w: Math.max(0, w), h: Math.max(0, h) }
  // The rectangle describes the outer bounds. Inset by half the actual stroke,
  // not just its odd/even pixel phase, so viewport clips cannot cut an edge in half.
  const insetX = width / 2
  const insetY = width / 2
  const left = snap(x, axes.x) + insetX
  const top = snap(y, axes.y) + insetY
  return {
    x: left, y: top,
    w: Math.max(0, snap(x + w, axes.x) - insetX - left),
    h: Math.max(0, snap(y + h, axes.y) - insetY - top),
  }
}

export function createLinePixelSnapper(ctx: CanvasRenderingContext2D, width: number, axes = pixelAxes(ctx)) {
  return (x1: number, y1: number, x2: number, y2: number) => {
    if (!axes || (x1 !== x2 && y1 !== y2)) return { x1, y1, x2, y2 }
    if (x1 === x2) {
      const x = snap(x1, axes.x, strokePhase(width, axes.x))
      return { x1: x, y1: snap(y1, axes.y), x2: x, y2: snap(y2, axes.y) }
    }
    const y = snap(y1, axes.y, strokePhase(width, axes.y))
    return { x1: snap(x1, axes.x), y1: y, x2: snap(x2, axes.x), y2: y }
  }
}

export function snapLineToPixels(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, width: number) {
  if (x1 !== x2 && y1 !== y2) return { x1, y1, x2, y2 }
  return createLinePixelSnapper(ctx, width)(x1, y1, x2, y2)
}
