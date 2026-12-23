import { DrawList } from './draw_list'
import type { PopupStyleTokens } from '../theme/component_styles'
import { rgba, type Color } from '../theme/theme'

function isDarkPopupSurface(style: PopupStyleTokens): boolean {
  const { r, g, b } = style.bgColor
  return (r * 0.299 + g * 0.587 + b * 0.114) < 140
}

export function drawPopupPanel(
  dl: DrawList,
  x: number,
  y: number,
  w: number,
  h: number,
  style: PopupStyleTokens,
): void {
  if (typeof dl.fillAndStrokeRect === 'function') {
    dl.fillAndStrokeRect(x, y, w, h, style.bgColor, style.borderColor, 1, style.borderRadius, {
      hairline: true,
      topHighlightColor: isDarkPopupSurface(style) ? rgba(255, 255, 255, 0.055) : undefined,
    })
  } else {
    dl.fillRect(x, y, w, h, style.bgColor, style.borderRadius)
    dl.strokeRect(x, y, w, h, style.borderColor, 1, style.borderRadius)
  }
  // The exterior clip protects the panel. destination-over would hide the
  // entire shadow when another popup or an opaque surface is already present.
  dl.outerShadow(
    x,
    y,
    w,
    h,
    style.shadowBlur,
    style.shadowColor,
    style.borderRadius,
    style.shadowOffsetX,
    style.shadowOffsetY,
  )
}

export function drawPopupResizeGrip(
  dl: DrawList,
  x: number,
  y: number,
  w: number,
  h: number,
  color: Color,
): void {
  const right = x + w - 4
  const bottom = y + h - 4
  dl.line(right - 7, bottom, right, bottom - 7, color, 1)
  dl.line(right - 3, bottom, right, bottom - 3, color, 1)
}
