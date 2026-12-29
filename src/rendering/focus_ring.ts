import { focusStyle, focusStrokeWidth } from '../theme/focus_style'
import type { Color, ResolvedTheme } from '../theme/theme'
import { contrastRatio } from '../theme/color_contrast'
import { resolveContrastText } from '../theme/interaction_style'
import type { DrawList } from './draw_list'

/** Rows, cells and picker targets must not bleed into adjacent targets. */
export function paintFocusOutline(dl: DrawList, theme: ResolvedTheme,
  x: number, y: number, width: number, height: number, color: Color, radius = 0): void {
  const line = focusStrokeWidth(theme)
  if (width <= line || height <= line) return
  dl.strokeRect(x, y, width, height, color, line, Math.min(radius, width / 2, height / 2))
}

/** A filled control needs contrast against its own surface, not the panel behind it. */
export function paintControlFocus(dl: DrawList, theme: ResolvedTheme, color: Color,
  x: number, y: number, width: number, height: number, radius: number,
  fill?: Color, detached = false): void {
  if (width <= 2 || height <= 2) return
  const alternate = fill && fill.a > 0 && contrastRatio(color, fill, theme.surfacePanel) < 3
  const ink = alternate ? resolveContrastText(theme, fill) : color
  const style = focusStyle(theme)
  const recipe = alternate || detached ? style.solid : style.control
  // Leave a sliver of the fill visible so a white ring cannot disappear into a light panel.
  const inset = alternate && Math.min(width, height) >= theme.fontSize * 1.5 ? 1.5 : 0
  dl.focusHalo(x + inset, y + inset, width - inset * 2, height - inset * 2,
    ink, Math.max(0, radius - inset), recipe)
}

/** The mark itself must remain unobscured. Callers reserve the three-pixel outset. */
export const markFocusOutset = 3
export function paintMarkFocus(dl: DrawList, theme: ResolvedTheme,
  x: number, y: number, width: number, height: number, radius: number): void {
  const pad = markFocusOutset
  if (width <= 2 || height <= 2) return
  paintControlFocus(dl, theme, theme.focusBorder, x - pad, y - pad,
    width + 2 * pad, height + 2 * pad, radius + pad, undefined, true)
}
