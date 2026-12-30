import type { PaintContext } from '../../rendering/paint_context'
import type { DrawList } from '../../rendering/draw_list'
import { paintSingleLineText } from '../../rendering/text_painter'
import { deriveButtonStyle, resolveBgColor } from '../../theme/component_styles'
import { deriveComponentPolicy } from '../../theme/component_policy'
import { paintIconGlyph } from '../icon'
import { paintControlSurface } from '../surface_appearance'
import type { GridActionTarget } from './grid_cell_content'
import { layoutActions, sameAction } from './grid_action_layout'
import type { GridColumnDef } from './grid_types'

export function paintActions<T extends Record<string, any>>(
  context: PaintContext, dl: DrawList, column: GridColumnDef<T>, row: T,
  x: number, y: number, w: number, h: number, disabled: boolean,
  hovered?: GridActionTarget<T>, pressed?: GridActionTarget<T>, focused?: GridActionTarget<T>,
): void {
  const { theme } = context
  const parts = layoutActions(column, row, { x, y, w, h }, theme, disabled)
  for (const part of parts) {
    const { rect, action, label, disabled: inactive } = part
    if (rect.width < 1 || rect.height < 1) continue
    const hover = !inactive && sameAction(part, hovered)
    const down = hover && sameAction(part, pressed)
    const quiet = action?.appearance !== 'button'
    const style = deriveButtonStyle(theme, quiet ? 'text' : action?.danger ? 'danger' : 'default')
    if (!quiet || hover) paintControlSurface(dl, rect, {
      background: resolveBgColor(style, { disabled: inactive, hovered: hover, pressed: down }),
      border: style.borderColor, borderRadius: style.borderRadius, borderWidth: style.borderWidth,
    }, { interactive: true, pressed: down, disabled: inactive, ...deriveComponentPolicy(theme).controlSurface })
    const custom = action?.color
    const color = inactive ? style.disabledText : (typeof custom === 'function' ? custom(row) : custom)
      ?? (quiet ? action?.danger ? theme.accentDanger : theme.textAccent : style.text)
    const cy = rect.y + rect.height / 2
    const size = Math.min(theme.fontSize, rect.height - 2, rect.width)
    const cx = rect.x + rect.width / 2
    if (size <= 0) continue
    const icon = part.part === 'overflow' ? 'more-horizontal' : part.part === 'arrow' ? 'chevron-down' : action?.icon
    const iconOnly = icon && (part.part !== 'main' || action?.iconOnly)
    const arrow = action?.kind === 'dropdown' && !iconOnly ? size : 0
    const leading = icon && !iconOnly ? size + 4 : 0
    if (icon) paintIconGlyph(context, { x: iconOnly ? cx - size / 2 : rect.x + 5, y: cy - size / 2, size, name: icon, color })
    if (arrow) paintIconGlyph(context, { x: rect.x + rect.width - size - 4, y: cy - size / 2, size, name: 'chevron-down', color })
    if (!iconOnly) paintSingleLineText(dl, { text: label, x: cx + (leading - arrow) / 2, y: cy,
      maxWidth: Math.max(0, rect.width - leading - arrow - 8), color,
      fontSize: theme.fontSize, fontFamily: theme.fontFamily, align: 'center' })
    if (part.part === 'arrow' && quiet) dl.line(rect.x, rect.y + 4, rect.x, rect.y + rect.height - 4, theme.borderDataStrong, 1)
    if (!inactive && sameAction(part, focused)) dl.strokeRect(rect.x, rect.y, rect.width, rect.height, theme.focusBorder, 1, 3)
  }
}
