import type { DrawList } from '../../rendering/draw_list'
import { paintFrozenBoundary } from '../../rendering/frozen_boundary_painter'
import type { ResolvedTheme } from '../../theme/theme'
import type { GridColumnDef } from './grid_types'
import type { GridViewport } from './grid_viewport'

/** A frozen edge belongs to the populated rows, not the empty viewport below. */
export function paintGridBoundaries<T extends Record<string, any>>(
  dl: DrawList, theme: ResolvedTheme, viewport: GridViewport<T>, columns: GridColumnDef<T>[],
  count: number, x: number, y: number, width: number,
): void {
  const left = viewport.fixedRegionWidth(columns)
  const right = viewport.rightFixedRegionWidth(columns)
  if (!left && !right) return
  const content = viewport.scrollableContentWidth(columns)
  const available = viewport.scrollableViewWidth(columns)
  if (content <= 0 || available <= 0) return
  const body = Math.min(viewport.viewHeight, Math.max(0, viewport.totalContentHeight(count) - viewport.scrollY))
  const footer = y + viewport.headerSectionHeight + viewport.viewHeight
  const length = viewport.headerSectionHeight + body
  dl.pushClip(x, y, width, footer - y + viewport.footerHeight)
  function edge(at: number, side: 'left' | 'right', active: boolean) {
    if (active && theme.contrastMode !== 'high') {
      paintFrozenBoundary(dl, { side, x: at, y, length, active, lineColor: theme.borderDataStrong,
        shadowColor: theme.elevation.popupShadowColor })
    } else dl.line(at, y, at, y + length, theme.borderDataStrong, 1)
    if (viewport.footerHeight > 0) dl.line(at, footer, at, footer + viewport.footerHeight, theme.borderDataStrong, 1)
  }
  if (left > 0 && left < width) edge(x + left, 'right', viewport.scrollX > 0)
  if (right > 0 && right < width) edge(x + width - right, 'left', viewport.scrollX < content - available)
  dl.popClip()
}
