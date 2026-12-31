import { paintIconGlyph } from '../icon'
import type { PaintContext } from '../../rendering/paint_context'
import { paintSingleLineText } from '../../rendering/text_painter'
import { deriveComponentPolicy } from '../../theme/component_policy'
import { TextMeasurer } from '../../core/text_measurer'
import { intersectRectsOrNull, pointInRect } from '../../core/geometry'
import type { GridCellStyleTokens, GridHeaderActionStyleTokens } from '../../theme/component_styles'
import { resolveBgColor, resolveTextColor, resolveMutedSortArrowColor } from '../../theme/component_styles'
import type { DrawList } from '../../rendering/draw_list'
import type { ResolvedTheme, Color } from '../../theme/theme'
import type { GridColumnBase, GridSortOrder } from './grid_types'

export function paintGridHeaderTitle(
  dl: DrawList, theme: ResolvedTheme, column: Pick<GridColumnBase, 'title' | 'align' | 'headerAlign'>,
  actions: GridHeaderActionLayout, y: number, height: number, tokens: GridCellStyleTokens, color: Color,
): void {
  const width = actions.titleRight - actions.titleLeft
  if (width <= 0 || height <= 0) return
  const align = column.headerAlign ?? (deriveComponentPolicy(theme).headerAlign === 'column' ? column.align : undefined) ?? 'left'
  dl.pushClip(actions.titleLeft, y, width, height)
  paintSingleLineText(dl, {
    text: column.title, align, maxWidth: width,
    x: actions.titleLeft + (align === 'center' ? width / 2 : align === 'right' ? width : 0),
    y: y + height / 2, color, fontSize: tokens.fontSize, fontFamily: tokens.fontFamily, fontWeight: 600,
  })
  dl.popClip()
}

export function paintGridSortIndicator(dl: DrawList, theme: ResolvedTheme, slot: GridHeaderActionRect,
  order: GridSortOrder, color: Color, background: Color): void {
  const x = slot.x + slot.w / 2
  const y = slot.y + slot.h / 2
  if (order) dl.chevron(x, y, order === 'asc' ? 'up' : 'down', color)
  else {
    const muted = resolveMutedSortArrowColor(theme, color, background)
    dl.chevron(x, y - 2.6, 'up', muted)
    dl.chevron(x, y + 2.6, 'down', muted)
  }
}

export interface GridHeaderActionRect {
  x: number
  y: number
  w: number
  h: number
}

export interface GridHeaderActionLayout {
  titleLeft: number
  titleRight: number
  titleTruncated: boolean
  iconSize: number
  sortRect: GridHeaderActionRect | null
  filterRect: GridHeaderActionRect | null
  groupBadgeRect: GridHeaderActionRect | null
}

export interface GridHeaderActionLayoutOptions {
  columnX: number
  columnWidth: number
  headerY: number
  headerHeight: number
  paddingH: number
  fontSize: number
  metrics: GridHeaderActionStyleTokens
  title?: string
  activeSort?: boolean
  showSort: boolean
  showFilter: boolean
  groupIndex: number
}

export function gridGroupBadgeLabel(groupIndex: number): string {
  return `G${groupIndex + 1}`
}

export function resolveGridHeaderActionLayout(
  options: GridHeaderActionLayoutOptions,
): GridHeaderActionLayout {
  const { slotSize, iconSize, badgeHeight, badgePaddingH, adaptiveTitleFont } = options.metrics
  const actionY = options.headerY + (options.headerHeight - slotSize) / 2
  const grouped = options.groupIndex >= 0
  const badgeWidth = grouped ? Math.max(slotSize,
    Math.ceil(gridGroupBadgeLabel(options.groupIndex).length * options.fontSize * 0.62 + badgePaddingH * 2)) : 0
  let sortWidth = options.showSort ? slotSize : 0
  let gap = options.metrics.gap
  let padding = options.paddingH
  const titleWidth = adaptiveTitleFont && options.title
    ? Math.ceil(TextMeasurer.measureWidth(options.title, options.fontSize, adaptiveTitleFont, 600)) : 0
  // The filter slot is always interactive. Only the passive sort hint may yield.
  const available = () => options.columnWidth - 2 * padding - (grouped ? badgeWidth + gap : 0)
    - (options.showFilter ? slotSize + gap : 0) - (sortWidth ? sortWidth + gap : 0)
  if (titleWidth && available() < titleWidth) {
    gap = Math.min(gap, 2)
    padding = Math.min(padding, 4)
    if (sortWidth && available() < titleWidth) {
      // The header itself handles sorting. The 6px chevron plus its stroke fits in 8px.
      sortWidth = grouped || options.activeSort ? Math.min(slotSize, 8) : 0
    }
  }
  let cursor = options.columnX + options.columnWidth - padding
  let groupBadgeRect: GridHeaderActionRect | null = null
  if (grouped) {
    groupBadgeRect = {
      x: cursor - badgeWidth,
      y: options.headerY + (options.headerHeight - badgeHeight) / 2,
      w: badgeWidth,
      h: badgeHeight,
    }
    cursor -= badgeWidth + gap
  }

  let filterRect: GridHeaderActionRect | null = null
  if (options.showFilter) {
    filterRect = { x: cursor - slotSize, y: actionY, w: slotSize, h: slotSize }
    cursor -= slotSize + gap
  }

  let sortRect: GridHeaderActionRect | null = null
  if (sortWidth) {
    sortRect = { x: cursor - sortWidth, y: actionY, w: sortWidth, h: slotSize }
    cursor -= sortWidth + gap
  }

  return {
    titleLeft: options.columnX + padding,
    titleRight: Math.max(options.columnX + padding, cursor),
    titleTruncated: titleWidth > 0 && available() < titleWidth,
    iconSize,
    sortRect,
    filterRect,
    groupBadgeRect,
  }
}

export function intersectGridHeaderActionRect(
  rect: GridHeaderActionRect,
  clip: GridHeaderActionRect,
): GridHeaderActionRect | null {
  const result = intersectRectsOrNull(
    { x: rect.x, y: rect.y, width: rect.w, height: rect.h },
    { x: clip.x, y: clip.y, width: clip.w, height: clip.h },
  )
  return result && { x: result.x, y: result.y, w: result.width, h: result.height }
}

export function gridHeaderActionRectContains(rect: GridHeaderActionRect, position: { x: number; y: number }): boolean {
  return pointInRect(position, rect)
}

export function paintGridFilterIndicator(
  context: PaintContext, dl: DrawList, tokens: GridCellStyleTokens, slot: GridHeaderActionRect,
  size: number, filtered: boolean, hovered: boolean, open: boolean, disabled: boolean,
): void {
  if (!disabled && (hovered || open)) {
    dl.fillRect(slot.x, slot.y, slot.w, slot.h, resolveBgColor(tokens.headerBgState, open ? 'selected' : 'hovered'), 3)
  }
  paintIconGlyph(context, {
    name: filtered || deriveComponentPolicy(context.theme).chrome === 'glass' ? 'filter' : 'chevron-down',
    x: slot.x + (slot.w - size) / 2, y: slot.y + (slot.h - size) / 2, size,
    color: resolveTextColor(tokens.headerArrowText, disabled ? 'disabled' : filtered ? 'selected' : 'normal'),
  })
}
