import { deriveComponentPolicy } from '../../theme/component_policy'
import type { PaintContext } from '../../rendering/paint_context'
import type { DrawList } from '../../rendering/draw_list'
import { paintProgress } from '../progress_painter'
import { paintSingleLineText } from '../../rendering/text_painter'
import { deriveButtonStyle, deriveCheckboxStyle, resolveBgColor, resolveTextColor } from '../../theme/component_styles'
import type { Color, ResolvedTheme } from '../../theme/theme'
import { measureBadgeLayout, paintBadgeContent } from '../badge'
import { measureChipLayout, paintChipContent } from '../chip'
import { paintIconGlyph } from '../icon'
import { paintCheckboxBox, paintControlSurface } from '../surface_appearance'
import type { GridResolvedCellPresentation } from './grid_display_resolver'

export interface GridActionTarget<T> { row: T; key: string; actionKey?: string; part?: 'main' | 'arrow' | 'overflow' }

export function paintGridCheckbox(
  dl: DrawList, theme: ResolvedTheme, cx: number, cy: number,
  available: number, checked: boolean, disabled: boolean,
): void {
  if (available <= 0) return
  const highContrast = theme.contrastMode === 'high'
  const style = deriveCheckboxStyle(theme)
  const size = Math.min(available, available >= style.boxSize + 10
    ? style.boxSize : style.compactBoxSize)
  const state = disabled ? 'disabled' : 'normal'
  const x = cx - size / 2
  const y = cy - size / 2
  paintCheckboxBox(dl, { x, y, width: size, height: size }, {
    background: resolveBgColor(checked ? style.checkedBoxBg : style.boxBg, state),
    border: checked && !highContrast ? undefined : resolveBgColor(style.boxBorder, state),
    borderRadius: style.borderRadius,
  }, { inCell: true, checkedProgress: checked ? 1 : 0, disabled, ...deriveComponentPolicy(theme).controlSurface })
  if (checked) dl.drawCheckmark(x, y, size, resolveTextColor(style.checkMark, state), 2)
}

export function actionBounds(x: number, y: number, w: number, h: number, controlHeight: number) {
  const width = Math.min(96, Math.max(0, w - 12))
  const height = Math.max(0, Math.min(controlHeight, h - 8))
  return { x: x + (w - width) / 2, y: y + (h - height) / 2, width, height }
}

function leadingSize(fontSize: number, height: number, available: number): number {
  return Math.max(0, Math.min(fontSize + 3, height - 4, available))
}

// Match the space used by the painter when deciding whether to reveal the full label.
export function gridLabelWidth<T extends Record<string, any>>(
  cell: GridResolvedCellPresentation<T>, available: number, height: number,
): number {
  const kind = cell.content?.kind
  return kind === 'icon' || kind === 'symbol'
    ? Math.max(0, available - leadingSize(cell.fontSize, height, available) - 7)
    : available
}

// Paint only visible cells. No widget or event target is allocated per data row.
export function paintGridContent<T extends Record<string, any>>(
  context: PaintContext, dl: DrawList, cell: GridResolvedCellPresentation<T>,
  x: number, y: number, width: number, height: number, padding: number, disabled: boolean,
  backdrop: Color, hovered?: GridActionTarget<T>, pressed?: GridActionTarget<T>,
): void {
  const { theme } = context
  const { args, content, displayText, fontFamily, fontSize, textColor } = cell
  const available = width - 2 * padding
  if (available < 1 || height < 4) return
  const cy = y + height / 2
  const centered = (w: number, h: number) => {
    w = Math.min(available, w)
    h = Math.min(height - 2, h)
    return { x: x + (width - w) / 2, y: cy - h / 2, width: w, height: h }
  }
  const action = args.column.action
  if (action) {
    const rect = actionBounds(x, y, width, height, theme.controlHeight)
    if (rect.width < 1 || rect.height < 1) return
    const inactive = disabled || !!action.disabled?.(args.row)
    const isHovered = !inactive && hovered?.row === args.row && hovered.key === args.column.key
    const isPressed = isHovered && pressed?.row === args.row && pressed.key === args.column.key
    const quiet = action.appearance === 'quiet'
    const style = deriveButtonStyle(theme, quiet && !isHovered ? 'text' : 'default')
    if (!quiet || isHovered) paintControlSurface(dl, rect, {
      background: resolveBgColor(style, { disabled: inactive, hovered: isHovered, pressed: isPressed }),
      border: style.borderColor, borderRadius: style.borderRadius, borderWidth: style.borderWidth,
    }, { interactive: true, pressed: isPressed, disabled: inactive, ...deriveComponentPolicy(theme).controlSurface })
    paintSingleLineText(dl, { text: action.label, x: x + width / 2, y: cy, maxWidth: Math.max(0, rect.width - 8),
      color: inactive ? style.disabledText : style.text, fontSize, fontFamily, align: 'center' })
    return
  }
  if (!content) return
  if (content.kind === 'badge') {
    const options = { status: content.status, appearance: content.appearance, leadingDot: content.dot, compact: height < 32 }
    const size = measureBadgeLayout(theme, displayText, options)
    paintBadgeContent(context, { ...options, backdrop, value: displayText, rect: centered(size.width, size.height) }, dl)
  } else if (content.kind === 'chip') {
    const size = measureChipLayout(theme, displayText, { compact: true })
    paintChipContent(context, { label: displayText, tone: content.tone, backdrop, rect: centered(size.width, size.height), selected: content.selected, disabled, centerLabel: true }, dl)
  } else if (content.kind === 'icon' || content.kind === 'symbol') {
    const size = leadingSize(fontSize, height, available)
    if (size <= 0) return
    const color = content.color ?? theme.textAccent
    if (content.kind === 'icon') {
      paintIconGlyph(context, { x: x + padding, y: cy - size / 2, size, name: content.icon, color })
    } else {
      dl.pushClip(x + padding, y, size, height)
      dl.fillText(content.glyph, x + padding + size / 2, cy, color, size, fontFamily, 'center', 'middle')
      dl.popClip()
    }
    const maxWidth = Math.max(0, available - size - 7)
    const align = cell.align
    const textX = x + padding + size + 7 + (align === 'right' ? maxWidth : align === 'center' ? maxWidth / 2 : 0)
    paintSingleLineText(dl, { text: displayText, x: textX, y: cy, maxWidth, align, color: textColor, fontSize, fontFamily })
  } else if (content.kind === 'progress') {
    paintProgress(context, dl, { x: x + padding, y: y + 1, width: available, height: height - 2 },
      content.fraction, { label: displayText, cell: { text: textColor, disabled } })
  }
}
