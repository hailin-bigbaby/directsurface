import type { Color } from '../theme/theme'
import type { deriveSelectionSurface } from '../theme/selection_style'
import type { DrawList } from './draw_list'

type Surface = NonNullable<ReturnType<typeof deriveSelectionSurface>>

/** A focus or custom border owns the edge. Never add a second stroke underneath. */
export function paintSelectionBand(dl: DrawList, x: number, y: number, width: number, height: number,
  surface: Surface, radius: number, edge: Color | null): void {
  if (width <= 0 || height <= 0) return
  if (!surface.finish && !edge) {
    dl.fillRect(x, y, width, height, surface.fill, radius)
    return
  }
  dl.fillAndStrokeRect(x, y, width, height, surface.fill, edge ?? undefined, edge ? 1 : 0,
    Math.max(0, Math.min(radius, width / 2, height / 2)), surface.finish)
  if (!edge && surface.lowerEdge && height >= 4) {
    dl.fillRect(x, y + height - 1, width, 1, surface.lowerEdge, 0)
  }
}
