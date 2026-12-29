import { TextMeasurer } from '../../core/text_measurer'
import type { Offset } from '../../core/render_object'
import type { ResolvedTheme } from '../../theme/theme'
import type { GridAction, GridActionMenuEntry, GridActionValue } from './grid_action_types'
import type { GridColumnDef } from './grid_types'
import type { GridActionTarget } from './grid_cell_content'

export function valueFor<T, V extends string | boolean>(value: GridActionValue<T, V> | undefined, row: T): V | undefined {
  return typeof value === 'function' ? value(row) : value
}

function hasVisibleItem<T>(items: readonly GridActionMenuEntry<T>[], row: T): boolean {
  return items.some(item => !('separator' in item) && valueFor(item.visible, row) !== false &&
    (!('items' in item) || hasVisibleItem(item.items, row)))
}

export interface ActionPart<T> extends GridActionTarget<T> {
  actionKey: string
  part: 'main' | 'arrow' | 'overflow'
  rect: { x: number; y: number; width: number; height: number }
  action?: GridAction<T>
  overflow?: GridAction<T>[]
  label: string
  disabled: boolean
}

export function sameAction<T>(a?: GridActionTarget<T>, b?: GridActionTarget<T>): boolean {
  return a?.row === b?.row && a?.key === b?.key && a?.actionKey === b?.actionKey && a?.part === b?.part
}

export function partAt<T>(parts: ActionPart<T>[], point: Offset): ActionPart<T> | undefined {
  return parts.find(({ rect: r }) => point.x >= r.x && point.x < r.x + r.width &&
    point.y >= r.y && point.y < r.y + r.height)
}

// Positions are in grid paint coordinates or global input coordinates, using the same cell origin.
export function layoutActions<T extends Record<string, any>>(
  column: GridColumnDef<T>, row: T, cell: { x: number; y: number; w: number; h: number },
  theme: ResolvedTheme, disabled: boolean, point?: Offset,
): ActionPart<T>[] {
  const height = Math.max(0, Math.min(theme.controlHeight, cell.h - 6))
  const y = cell.y + (cell.h - height) / 2
  if (point && (point.y < y || point.y >= y + height)) return []
  const gap = 4
  const available = Math.max(0, cell.w - 8)
  const iconSize = theme.fontSize
  const arrowWidth = Math.ceil(iconSize + 8)
  const menuWidth = Math.min(available, Math.max(24, height))
  const groups = []
  let total = 0
  for (const action of column.actions ?? []) {
    if (valueFor(action.visible, row) === false) continue
    const label = valueFor(action.label, row) || action.key
    const iconOnly = action.iconOnly && action.icon
    const text = iconOnly ? 0 : Math.ceil(TextMeasurer.measureWidth(label, theme.fontSize, theme.fontFamily))
    const icon = action.icon ? iconSize + (iconOnly ? 0 : gap) : 0
    const arrow = action.kind === 'split' ? arrowWidth : action.kind === 'dropdown' && !iconOnly ? iconSize : 0
    const width = Math.max(24, text + icon + (action.appearance === 'button' ? 18 : 10)) + arrow
    total += (groups.length ? gap : 0) + width
    groups.push({ action, label, width })
  }
  let count = groups.length
  const collapse = total > available && column.actionOverflow !== 'clip'
  if (collapse) {
    while (count && total + gap + menuWidth > available) {
      count--
      total -= groups[count]!.width + (count ? gap : 0)
    }
    total += (count ? gap : 0) + menuWidth
  }
  const spare = Math.max(0, available - total)
  let x = cell.x + 4 + (column.align === 'left' ? 0 : column.align === 'right' ? spare : spare / 2)
  const parts: ActionPart<T>[] = []
  for (let i = 0; i < count; i++) {
    const { action, label, width } = groups[i]!
    if (point && (point.x < x || point.x >= x + width)) {
      x += width + gap
      continue
    }
    const split = action.kind === 'split'
    const mainWidth = split ? width - arrowWidth : width
    const base = { action, label, row, key: column.key, actionKey: action.key }
    const inactive = disabled || !!valueFor(action.disabled, row)
    if (!point || point.x < x + mainWidth) {
      const mainDisabled = inactive || (split ? !!valueFor(action.primaryDisabled, row)
        : action.kind === 'dropdown' && !hasVisibleItem(action.items, row))
      parts.push({ ...base, part: 'main', disabled: mainDisabled, rect: { x, y, width: mainWidth, height } })
    }
    if (split && (!point || point.x >= x + mainWidth)) {
      const arrowDisabled = inactive || !!valueFor(action.menuDisabled, row) || !hasVisibleItem(action.items, row)
      parts.push({ ...base, part: 'arrow', disabled: arrowDisabled,
        rect: { x: x + mainWidth, y, width: arrowWidth, height } })
    }
    if (point) return parts
    x += width + gap
  }
  if (collapse && (!point || (point.x >= x && point.x < x + menuWidth))) {
    const rest = groups.slice(count)
    parts.push({ row, key: column.key, actionKey: '', part: 'overflow', label: '更多',
      disabled: disabled || rest.every(({ action }) => {
        if (valueFor(action.disabled, row)) return true
        if (action.kind === 'split') return !!valueFor(action.primaryDisabled, row) &&
          (!!valueFor(action.menuDisabled, row) || !hasVisibleItem(action.items, row))
        return action.kind === 'dropdown' && !hasVisibleItem(action.items, row)
      }),
      overflow: rest.map(group => group.action), rect: { x, y, width: menuWidth, height } })
  }
  return parts
}
