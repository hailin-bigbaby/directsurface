import { popupViewportRect } from '../../core/popup_manager'
import { TooltipManager, TooltipService } from '../tooltip'
import { MenuPopup, type ContextMenuEntry } from '../menu_popup'
import type { GridActionMenuEntry } from './grid_action_types'
import { sameAction, valueFor, type ActionPart } from './grid_action_layout'
import type { GridActionTarget } from './grid_cell_content'

// Build menus only when opened. Stable paths let selection recheck every ancestor.
function actionMenu<T>(part: ActionPart<T>) {
  const row = part.row
  const handlers = new Map<string, (row: T) => void>()
  function entries(items: readonly GridActionMenuEntry<T>[], path: string[], blocked: boolean): ContextMenuEntry[] {
    const result: ContextMenuEntry[] = []
    let separator = false
    for (const item of items) {
      if ('separator' in item) {
        separator = result.length > 0
        continue
      }
      if (valueFor(item.visible, row) === false) continue
      const next = [...path, item.key]
      const key = JSON.stringify(next)
      const disabled = blocked || !!valueFor(item.disabled, row)
      const children = 'items' in item ? entries(item.items, next, disabled) : undefined
      if (children && !children.length) continue
      if (separator) result.push({ separator: true })
      separator = false
      result.push({ key, label: valueFor(item.label, row) || item.key, disabled,
        icon: item.icon, danger: item.danger, items: children })
      if (!disabled && 'invoke' in item) handlers.set(key, target => item.invoke(target))
    }
    return result
  }

  const items: ContextMenuEntry[] = []
  if (part.overflow) {
    for (const action of part.overflow) {
      if (action.kind !== 'split') {
        items.push(...entries([action], ['action'], part.disabled))
        continue
      }
      const disabled = part.disabled || !!valueFor(action.disabled, row)
      items.push(...entries([{ key: action.key, label: action.label, danger: action.danger,
        icon: action.icon, invoke: target => action.invoke(target) }], ['main'],
        disabled || !!valueFor(action.primaryDisabled, row)))
      items.push(...entries([{ key: action.key, label: (valueFor(action.label, row) || action.key) + ' ▾',
        items: action.items }], ['menu'], disabled || !!valueFor(action.menuDisabled, row)))
    }
  } else if (part.action && 'items' in part.action) {
    items.push(...entries(part.action.items, [], part.disabled))
  }
  return { items, handlers }
}

export class GridActionController<T> {
  focused?: GridActionTarget<T>
  private popup?: MenuPopup

  constructor(private readonly owner: object, private readonly repaint: () => void) {}

  focusOut(): void {
    // PopupManager temporarily removes grid focus when it installs the menu scope.
    if (!this.popup) this.reset()
  }

  closeMenu(): void {
    this.popup?.dismiss()
  }

  reset(): void {
    this.closeMenu()
    if (this.focused) {
      this.focused = undefined
      this.repaint()
    }
  }

  activate(part: ActionPart<T>, refresh: () => ActionPart<T>[]): void {
    if (part.disabled) return
    const action = part.action
    if (part.part === 'main' && action && 'invoke' in action) {
      action.invoke(part.row)
      return
    }
    const { items, handlers } = actionMenu(part)
    if (!items.length) return
    this.popup?.dismiss()
    const popup = new MenuPopup({
      owner: this.owner, items,
      position: (_, { bounds, totalHeight }) => {
        const below = part.rect.y + part.rect.height + 2
        const above = part.rect.y - totalHeight - 2
        const flip = below + totalHeight > bounds.y + bounds.height - 4 && above >= bounds.y + 4
        return { x: part.rect.x, y: flip ? above : below }
      },
      bounds: context => popupViewportRect(context),
      onClose: () => { if (this.popup === popup) this.popup = undefined },
      onSelect: key => {
        if (this.popup !== popup || !handlers.has(key)) return
        popup.dismiss()
        const current = refresh().find(candidate => sameAction(candidate, part))
        if (!current || current.disabled) return
        actionMenu(current).handlers.get(key)?.(current.row)
      },
    })
    const tooltip = TooltipService.currentOrNull
    if (tooltip instanceof TooltipManager) tooltip.hideForTarget(this.owner)
    this.popup = popup
    popup.open()
  }

  keyDown(event: KeyboardEvent, refresh: () => ActionPart<T>[], single: boolean): boolean {
    const accept = event.key === 'Enter' || event.key === ' '
    const menu = event.altKey && event.key === 'ArrowDown'
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (event.ctrlKey || event.metaKey || (event.altKey && !menu)) return false
    if (!this.focused && !accept) return false
    if (!accept && !step && !menu) {
      this.reset()
      if (event.key !== 'Escape') return false
      event.preventDefault()
      return true
    }
    event.preventDefault()
    if (event.repeat && !step) return true
    const all = refresh()
    const parts = all.filter(part => !part.disabled)
    const index = parts.findIndex(part => sameAction(part, this.focused))
    if (!parts.length) {
      this.reset()
      return true
    }
    if (single) {
      this.reset()
      if (accept) this.activate(parts[0]!, refresh)
      return true
    }
    if (index < 0) {
      this.focused = parts[0]
      this.repaint()
    } else if (step) {
      this.focused = parts[(index + step + parts.length) % parts.length]
      this.repaint()
    } else {
      const current = parts[index]!
      const target = menu ? parts.find(p => p.actionKey === current.actionKey &&
        (p.part !== 'main' || p.action?.kind === 'dropdown')) : current
      if (target) this.activate(target, refresh)
    }
    return true
  }
}
