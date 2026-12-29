import type { DrawList } from '../rendering/draw_list'
import { surfaceFinish } from '../rendering/surface_material'
import { resolveContrastText, type TextInputStyleTokens } from '../theme/component_styles'
import { lerpColor, type ResolvedTheme } from '../theme/theme'

/** Return the text colour for this exact selection backdrop. */
export function paintPickerSlot(dl: DrawList, theme: ResolvedTheme, x: number, y: number,
  width: number, height: number, outlined = false) {
  const fill = theme.contrastMode === 'high' ? theme.accentPrimary : theme.selectionMuted
  const radius = Math.min(outlined ? 6 : 4, Math.max(0, Math.min(width, height) / 2))
  if (width > 0 && height > 0) {
    if (outlined && theme.contrastMode !== 'high') {
      dl.fillAndStrokeRect(x, y, width, height, fill, lerpColor(fill, theme.textAccent, .44),
        1, radius, surfaceFinish(theme, 'selection'))
    } else dl.fillRect(x, y, width, height, fill, radius)
  }
  return resolveContrastText(theme, fill, theme.textAccent, theme.surfacePopup)
}

export function paintActiveSegment(dl: DrawList, theme: ResolvedTheme, style: TextInputStyleTokens,
  x: number, y: number, width: number, height: number) {
  const inset = Math.max(0, Math.floor((height - style.fontSize - style.padding) / 2))
  return paintPickerSlot(dl, theme, x - 2, y + inset, width + 4, height - 2 * inset)
}
