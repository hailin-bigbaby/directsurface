import { colorToCSS, type Color } from '../theme/theme'
import type { DrawList } from './draw_list'
import { resolveHairlineWidth, snapLineToPixels } from './pixel_geometry'

export type FrozenBoundaryShadowSide = 'bottom' | 'left' | 'right'

export interface FrozenBoundaryPaintOptions {
  side: FrozenBoundaryShadowSide
  x: number
  y: number
  length: number
  active: boolean
  lineColor: Color
  shadowColor: Color
}

export function paintFrozenBoundary(
  dl: DrawList,
  options: FrozenBoundaryPaintOptions,
): void {
  if (options.length <= 0) return

  const { side, x, y, length, lineColor, shadowColor } = options
  const ctx = (dl as unknown as { ctx?: CanvasRenderingContext2D }).ctx
  const lineWidth = ctx ? resolveHairlineWidth(ctx, 1) : 1
  if (side === 'bottom') dl.line(x, y, x + length, y, lineColor, lineWidth)
  else dl.line(x, y, x, y + length, lineColor, lineWidth)

  const spread = options.active ? 10 : 5
  const peakAlpha = options.active ? 0.14 : 0.07
  const midAlpha = peakAlpha * 0.38
  if (ctx && typeof ctx.createLinearGradient === 'function' && typeof ctx.fillRect === 'function') {
    const snapped = side === 'bottom'
      ? snapLineToPixels(ctx, x, y, x + length, y, lineWidth)
      : snapLineToPixels(ctx, x, y, x, y + length, lineWidth)
    const halfLine = lineWidth / 2
    const startColor = colorToCSS({ ...shadowColor, a: peakAlpha })
    const midColor = colorToCSS({ ...shadowColor, a: midAlpha })
    const endColor = colorToCSS({ ...shadowColor, a: 0 })
    ctx.save()
    let grad: CanvasGradient
    if (side === 'bottom') {
      const startY = snapped.y1 + halfLine
      grad = ctx.createLinearGradient(0, startY, 0, startY + spread)
      grad.addColorStop(0, startColor)
      grad.addColorStop(0.45, midColor)
      grad.addColorStop(1, endColor)
      ctx.fillStyle = grad
      ctx.fillRect(snapped.x1, startY, snapped.x2 - snapped.x1, spread)
    } else if (side === 'right') {
      const startX = snapped.x1 + halfLine
      grad = ctx.createLinearGradient(startX, 0, startX + spread, 0)
      grad.addColorStop(0, startColor)
      grad.addColorStop(0.45, midColor)
      grad.addColorStop(1, endColor)
      ctx.fillStyle = grad
      ctx.fillRect(startX, snapped.y1, spread, snapped.y2 - snapped.y1)
    } else {
      const startX = snapped.x1 - halfLine
      grad = ctx.createLinearGradient(startX, 0, startX - spread, 0)
      grad.addColorStop(0, startColor)
      grad.addColorStop(0.45, midColor)
      grad.addColorStop(1, endColor)
      ctx.fillStyle = grad
      ctx.fillRect(startX - spread, snapped.y1, spread, snapped.y2 - snapped.y1)
    }
    ctx.restore()
    return
  }

  const alphas = options.active
    ? [0.14, 0.085, 0.045, 0.02]
    : [0.075, 0.04, 0.018]
  for (let index = 0; index < alphas.length; index++) {
    const color = { ...shadowColor, a: alphas[index]! }
    if (side === 'bottom') {
      dl.fillRect(x, y + index + 1, length, 1, color, 0)
    } else if (side === 'right') {
      dl.fillRect(x + index + 1, y, 1, length, color, 0)
    } else {
      dl.fillRect(x - index - 1, y, 1, length, color, 0)
    }
  }
}
