import { pickerFooterLayout } from '../rendering/popup_painter'
import { paintFocusOutline } from '../rendering/focus_ring'
import { clampXToPopupViewport, type PopupContext } from '../core/popup_manager'
import { deriveDatePickerStyle, type DatePickerStyleTokens } from '../theme/component_styles'
import type { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import type { Offset } from '../core/render_object'

type PickerKind = 'date' | 'time' | 'dates' | 'times' | 'dateTimes'
const inset = 4

/** Measure in logical units. The same metrics drive placement, paint and hit testing. */
export function pickerMetrics(context: PopupContext, kind: PickerKind, columns = 2) {
  const base = deriveDatePickerStyle(context.theme)
  const available = Math.max(1, context.viewport.width - inset * 2)
  const height = Math.max(1, context.viewport.height - inset * 2)
  const range = kind === 'dates' || kind === 'times' || kind === 'dateTimes'
  const units = kind === 'time' || kind === 'times' ? columns * 2 : 7
  const natural = Math.max(units * base.cellSize + base.padding * 2,
    kind === 'dateTimes' ? base.fontSize * 18 : kind === 'times' ? base.fontSize * 12 : 0)
  const single = range && 2 * natural + Math.max(8, base.padding) > available
  const headerRows = range ? (single ? 2 : 1) : 0
  // Calendar/clock bodies have seven rows and one navigation row.
  const rows = (kind === 'dateTimes' ? 10 : 9) + headerRows
  const pads = kind === 'date' || kind === 'times' || kind === 'dateTimes' ? 3 : kind === 'time' ? 4 : 2
  const padding = height < rows * base.cellSize + pads * base.padding + base.footerHeight
    ? Math.min(4, base.padding) : base.padding
  const footerHeight = Math.min(base.footerHeight, Math.max(base.cellSize, Math.floor(height / 8)))
  const cellSize = Math.max(1, Math.min(base.cellSize,
    Math.floor((height - footerHeight - padding * pads) / rows),
    Math.floor((available - 2 * padding) / units)))
  const style: DatePickerStyleTokens = cellSize === base.cellSize && padding === base.padding && footerHeight === base.footerHeight
    ? base : { ...base, cellSize, padding, footerHeight, headerHeight: cellSize + padding,
      fontSize: Math.min(base.fontSize, cellSize * .7),
      navFontSize: Math.min(base.navFontSize, cellSize * .82),
      weekLabelFontSize: Math.min(base.weekLabelFontSize, cellSize * .65) }
  const paneWidth = Math.min(available, single ? Math.max(base.fontSize * 17, natural) : natural)
  return { style, single, available, header: headerRows * cellSize, paneWidth }
}

export function placePicker(context: PopupContext, anchor: Offset & { h: number }, width: number, height: number) {
  const top = (context.viewport.y ?? 0) + inset
  const bottom = top + context.viewport.height - inset * 2
  const below = anchor.y + anchor.h + inset
  const above = anchor.y - height - inset
  const preferred = below + height <= bottom ? below : above >= top ? above :
    anchor.y - top > bottom - anchor.y - anchor.h ? top : bottom - height
  return { panelX: clampXToPopupViewport(anchor.x, width, context, inset),
    panelY: Math.max(top, Math.min(bottom - height, preferred)) }
}

/** Derive the hit row from the painted bottom edge, including any range header. */
export function pickerFooterIndex(point: Offset, layout: {
  panelX: number; panelY: number; panelW: number; panelH: number
  style: DatePickerStyleTokens
}, count: number): number {
  const bottom = layout.panelY + layout.panelH
  if (point.y < bottom - layout.style.footerHeight || point.y >= bottom) return -1
  const { inset, buttonWidth } = pickerFooterLayout(layout.panelW, layout.style.padding, count)
  const local = point.x - layout.panelX - inset
  return buttonWidth > 0 && local >= 0 && local < buttonWidth * count ? Math.floor(local / buttonWidth) : -1
}

interface RangeHeader {
  panelX: number
  panelY: number
  panelW: number
  header: number
  single: boolean
  style: DatePickerStyleTokens
}

export function pickerEndpoint(point: Offset, layout: RangeHeader): 0 | 1 | null {
  const { panelX, panelY, panelW, header, single } = layout
  if (point.y < panelY || point.y >= panelY + header || point.x < panelX || point.x >= panelX + panelW) return null
  return (single ? point.y < panelY + header / 2 : point.x < panelX + panelW / 2) ? 0 : 1
}

export function paintPickerEndpoints(dl: DrawList, context: PaintContext, offset: Offset, layout: RangeHeader,
  active: 0 | 1, start: string, end: string): void {
  if (!layout.header) return
  const { style, single, panelW, header } = layout
  const w = single ? panelW : panelW / 2
  const h = single ? header / 2 : header
  for (const i of [0, 1] as const) {
    const x = offset.x + (single ? 0 : i * w)
    const y = offset.y + (single ? i * h : 0)
    if (i === active) {
      dl.fillRect(x + 4, y + 2, w - 8, h - 4, context.theme.selectionMuted, 5)
      if (context.theme.contrastMode === 'high') paintFocusOutline(dl, context.theme, x + 4, y + 2, w - 8, h - 4, context.theme.focusBorder, 5)
    }
    dl.fillText(i ? '结束' : '开始', x + 10, y + h / 2, i === active ? style.accentText : style.weekendText,
      style.weekLabelFontSize, style.fontFamily, 'left', 'middle', 500)
    const value = (i ? end : start) || '请选择'
    dl.fillText(value, x + w - 10, y + h / 2, style.text,
      Math.max(1, Math.min(style.fontSize, (w - 52) / Math.max(1, value.length * .59))), style.fontFamily, 'right', 'middle', 500)
  }
}

// Both time-only and civil date-time ranges use the same summary.
export function pickerDuration(seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  const rest = seconds % 60
  let text = ''
  if (days) text += days + ' 天 '
  if (hours) text += hours + ' 小时 '
  if (minutes) text += minutes + ' 分 '
  if (rest) text += rest + ' 秒'
  return '共 ' + (text.trimEnd() || '0 分')
}
