import { surfaceFinish } from '../rendering/surface_material'
import { deriveDockWorkbenchStyle, type DockWorkbenchStyleTokens } from '../theme/component_styles'
import { splitGeometry } from './splitter'
import type { Rect } from '../core/render_object'
import type { DrawList } from '../rendering/draw_list'

export type DockGuideZone = 'center' | 'left' | 'right' | 'top' | 'bottom'

export function dockSplitRatio(zone: DockGuideZone): number {
  const share = 0.32
  return zone === 'right' || zone === 'bottom' ? 1 - share : share
}

export function dockPreviewRect(rect: Rect, zone: DockGuideZone): Rect {
  if (zone === 'center') {
    return {
      x: rect.x + rect.width * 0.25,
      y: rect.y + rect.height * 0.25,
      width: rect.width * 0.5,
      height: rect.height * 0.5,
    }
  }
  const horizontal = zone === 'left' || zone === 'right'
  const trailing = zone === 'right' || zone === 'bottom'
  const { first, second, bar } = splitGeometry(horizontal ? rect.width : rect.height, dockSplitRatio(zone))
  const start = trailing ? first + bar : 0
  const size = trailing ? second : first
  return horizontal ? { ...rect, x: rect.x + start, width: size } : { ...rect, y: rect.y + start, height: size }
}

const hints = { left: '停靠到左侧', right: '停靠到右侧', top: '停靠到上方', bottom: '停靠到下方', center: '合并为标签页' }

export function paintDockPreview(dl: DrawList, zone: DockGuideZone, rect: Rect): void {
  const theme = dl.theme
  const style = deriveDockWorkbenchStyle(theme)
  const { x, y, width, height } = rect
  if (width < 2 || height < 2) return
  const high = theme.contrastMode === 'high'
  const radius = Math.min(style.guideRadius, width / 2, height / 2)
  dl.fillAndStrokeRect(x, y, width, height, high ? style.dropPreviewBg : { ...theme.accentPrimary, a: 0.115 },
    theme.focusBorder, high ? 2 : 1.5, radius)
  const w = Math.ceil(theme.fontSize * 8.5)
  const h = theme.controlHeight
  if (width < w + 16 || height < h * 5 + 64) return
  const left = x + (width - w) / 2
  const top = y + height - 2 * h
  dl.fillAndStrokeRect(left, top, w, h, theme.accentPrimary, theme.focusBorder, 1, radius)
  dl.fillText(hints[zone], x + width / 2, top + h / 2, theme.textOnAccent, theme.fontSize, theme.fontFamily, 'center', 'middle', 600)
}

export function paintDockGuideButton(dl: DrawList, zone: DockGuideZone, rect: Rect, active: boolean,
  style: DockWorkbenchStyleTokens, detached: boolean): void {
  const { x, y, width, height } = rect
  const theme = dl.theme
  const high = theme.contrastMode === 'high'
  const finish = surfaceFinish(theme, 'satin')
  if (detached && finish) dl.fillRect(x, y + 2, width, height, style.guideShadowBg, style.guideRadius)
  dl.fillAndStrokeRect(x, y, width, height, active ? theme.accentPrimary : style.guideButtonBg,
    active ? theme.focusBorder : style.guideButtonBorder, active && high ? 2 : 1, style.guideRadius, active ? undefined : finish && { topHighlightColor: finish.topHighlightColor })
  const inset = Math.min(8, Math.round(width / 5))
  paintDockGuideIcon(dl, zone, {
    x: x + inset, y: y + inset, width: width - 2 * inset, height: height - 2 * inset,
  }, active ? theme.textOnAccent : style.guideIcon, active ? theme.textOnAccent : style.guideIconFill)
}

export function paintDockGuideCluster(dl: DrawList, hits: readonly { guideRect: Rect }[], padding: number): void {
  if (!hits.length) return
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const { guideRect: r } of hits) {
    x = Math.min(x, r.x - padding)
    y = Math.min(y, r.y - padding)
    right = Math.max(right, r.x + r.width + padding)
    bottom = Math.max(bottom, r.y + r.height + padding)
  }
  const t = dl.theme
  const style = deriveDockWorkbenchStyle(t)
  const radius = style.guideRadius + padding
  const finish = surfaceFinish(t, 'elevated')
  if (finish) dl.outerShadow(x, y, right - x, bottom - y, 16, style.guideShadowActiveBg, radius, 0, 5)
  dl.fillAndStrokeRect(x, y, right - x, bottom - y, t.surfacePopup, t.borderDataStrong, 1, radius, finish)
}

function paintDockGuideIcon(
  dl: DrawList,
  zone: DockGuideZone,
  rect: Rect,
  lineColor: { r: number; g: number; b: number; a: number },
  fillColor: { r: number; g: number; b: number; a: number },
): void {
  if (zone === 'center') {
    dl.strokeRect(rect.x + 2, rect.y + 3, rect.width - 4, rect.height - 6, lineColor, 1, 2)
    dl.fillRect(rect.x + 5, rect.y + 6, rect.width - 10, 4, fillColor, 1)
    dl.line(rect.x + 5, rect.y + 13, rect.x + rect.width - 5, rect.y + 13, lineColor, 1)
    return
  }
  dl.strokeRect(rect.x, rect.y, rect.width, rect.height, lineColor, 1, 2)
  if (zone === 'left') {
    dl.fillRect(rect.x + 2, rect.y + 2, rect.width * 0.45, rect.height - 4, fillColor, 1)
    return
  }
  if (zone === 'right') {
    dl.fillRect(rect.x + rect.width * 0.55 - 2, rect.y + 2, rect.width * 0.45, rect.height - 4, fillColor, 1)
    return
  }
  if (zone === 'top') {
    dl.fillRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height * 0.45, fillColor, 1)
    return
  }
  dl.fillRect(rect.x + 2, rect.y + rect.height * 0.55 - 2, rect.width - 4, rect.height * 0.45, fillColor, 1)
}
