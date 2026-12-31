import { deriveComponentPolicy } from '../theme/component_policy'
import { surfaceFinish } from '../rendering/surface_material'
import { TextMeasurer } from '../core/text_measurer'
import { GET_POPUP_ANCHOR_RECT } from '../core/popup_anchor'
import type { BoxConstraints, LayoutContext, Offset, Rect } from '../core/render_object'
import { RenderObject, constrainSize } from '../core/render_object'
import { PopupManager, popupViewportRect, type Popup, type PopupContext } from '../core/popup_manager'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { RenderBox } from '../layout/render_box'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import {
  deriveToolbarStyle,
  deriveToolbarButtonStyle,
  type ButtonVariant,
  resolveBgColor,
  resolveTextColor,
  type InteractionStateInput,
  type ToolbarStyleTokens,
} from '../theme/component_styles'
import { paintIconGlyph, type IconName } from './icon'
import { TooltipManager, TooltipService } from './tooltip'
import { FocusableControl, paintFocusRing, type ControlInteractionSnapshot } from './focusable_control'
import type { ContextMenuEntry } from './context_menu'
import { MenuPopup } from './menu_popup'

export type ToolbarSlot = 'leading' | 'trailing'
export type ToolbarActionSource = 'pointer' | 'keyboard'

interface ToolbarItemBase {
  id: string
  visible?: boolean
  disabled?: boolean
  tooltip?: string
  showLabel?: boolean
}

export interface ToolbarButtonItem extends ToolbarItemBase {
  kind: 'button'
  variant?: ButtonVariant
  label: string
  icon?: IconName
  onClick?: (source?: ToolbarActionSource) => void
}

export interface ToolbarToggleItem extends ToolbarItemBase {
  kind: 'toggle'
  label: string
  icon?: IconName
  checked: boolean | 'mixed'
  onChange?: (checked: boolean, source?: ToolbarActionSource) => void
}

export interface ToolbarDropDownItem extends ToolbarItemBase {
  kind: 'dropdown'
  label: string
  icon?: IconName
  items: ContextMenuEntry[]
  onSelect?: (key: string, source?: ToolbarActionSource) => void
}

export interface ToolbarSeparatorItem extends ToolbarItemBase {
  kind: 'separator'
}

export type ToolbarItem =
  | ToolbarButtonItem
  | ToolbarToggleItem
  | ToolbarDropDownItem
  | ToolbarSeparatorItem

export interface ToolbarGroup {
  /** Optional user-facing overflow heading; id is never displayed. */
  label?: string
  /** Default: items may overflow independently. */
  overflow?: 'items' | 'group'
  id: string
  slot: ToolbarSlot
  visible?: boolean
  items: ToolbarItem[]
}

interface ToolbarMeasuredItem {
  item: ToolbarItem
  width: number
}

interface ToolbarMeasuredGroup {
  group: ToolbarGroup
  items: ToolbarMeasuredItem[]
  width: number
}

interface ToolbarOverflowEntry {
  groupId: string
  item: ToolbarItem
}

interface ToolbarItemLayout {
  id: string
  rect: Rect
  item: ToolbarItem | null
  groupId: string
  disabled: boolean
  interactive: boolean
  tooltip: string
  overflowButton?: boolean
}

interface ToolbarResolvedLayout {
  visibleLeading: ToolbarMeasuredGroup[]
  visibleTrailing: ToolbarMeasuredGroup[]
  overflowEntries: ToolbarOverflowEntry[]
  itemLayouts: ToolbarItemLayout[]
  leftWidth: number
  rightWidth: number
  contentHeight: number
}

const OVERFLOW_ITEM_ID = '__toolbar_overflow__'

function isSeparator(item: ToolbarItem): item is ToolbarSeparatorItem {
  return item.kind === 'separator'
}

function isDropdown(item: ToolbarItem): item is ToolbarDropDownItem {
  return item.kind === 'dropdown'
}

function isToggle(item: ToolbarItem): item is ToolbarToggleItem {
  return item.kind === 'toggle'
}

function isActionItem(item: ToolbarItem): item is ToolbarButtonItem | ToolbarToggleItem | ToolbarDropDownItem {
  return item.kind !== 'separator'
}

function collectContextMenuKeys(
  items: ContextMenuEntry[],
  owner: ToolbarDropDownItem,
  map: Map<string, ToolbarDropDownItem>,
): void {
  for (const entry of items) {
    if ('separator' in entry && entry.separator === true) continue
    map.set(entry.key, owner)
    if (entry.items) collectContextMenuKeys(entry.items, owner, map)
  }
}

export class RenderToolbar extends FocusableControl implements InteractiveRenderObject {
  /** The parent surface supplies the chrome for this toolbar. */
  embeddedStrip = false
  static override debugTypeName = 'RenderToolbar'
  private _groups: ToolbarGroup[] = []
  private _disabled = false
  private _disposed = false
  private _resolvedLayout: ToolbarResolvedLayout = {
    visibleLeading: [],
    visibleTrailing: [],
    overflowEntries: [],
    itemLayouts: [],
    leftWidth: 0,
    rightWidth: 0,
    contentHeight: 0,
  }
  private _hoveredItemId = ''
  private _hoverPosition?: Offset
  private _pressedItemId = ''
  private _keyboardItemId = ''
  private _openItemId = ''
  private _popupProxy: Popup | null = null
  private _rootPopup: MenuPopup | null = null
  private _groupsRevision = 0
  private _menuRevision = 0
  private readonly _reportActionSource: boolean
  readonly preservesCurrentFocusOnPointerDown: boolean
  private readonly _onActionRequest?: (id: string, source: ToolbarActionSource) => boolean

  /** Limit the strip and its overflow to shortcuts when a menu presents the full command groups. */
  private readonly _quickAccessIds?: ReadonlySet<string>

  constructor(options?: {
    quickAccessIds?: ReadonlySet<string>
    groups?: ToolbarGroup[]
    disabled?: boolean
    preserveFocusOnPointerDown?: boolean
    onActionRequest?: (id: string, source: ToolbarActionSource) => boolean
  }) {
    super({ disabled: options?.disabled ?? false })
    this._disabled = options?.disabled ?? false
    this.preservesCurrentFocusOnPointerDown = options?.preserveFocusOnPointerDown ?? false
    this._onActionRequest = options?.onActionRequest
    this._reportActionSource = !!options?.onActionRequest || this.preservesCurrentFocusOnPointerDown
    this._quickAccessIds = options?.quickAccessIds && new Set(options.quickAccessIds)
    if (options?.groups) this._groups = [...options.groups]
  }

  get disabled(): boolean { return this._disabled }
  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    this.setDisabledState(value)
  }

  get groups(): readonly ToolbarGroup[] {
    return this._groups
  }

  addGroup(group: ToolbarGroup): void {
    this._groupsRevision++
    this._groups.push(group)
    this.markNeedsLayout()
  }

  removeGroup(id: string): void {
    const next = this._groups.filter(group => group.id !== id)
    if (next.length === this._groups.length) return
    this._groupsRevision++
    this._groups = next
    this._syncInteractiveStateAfterGroupChange()
    this.markNeedsLayout()
  }

  setGroups(groups: ToolbarGroup[]): void {
    const pressed = this._pressedItemId && this.buttonIdentity(this._pressedItemId)
    this._groupsRevision++
    this._dismissMenu()
    this._groups = [...groups]
    if (pressed && pressed !== this.buttonIdentity(this._pressedItemId)) this.cancelItemPress()
    this._syncInteractiveStateAfterGroupChange()
    this.markNeedsLayout()
  }

  /** Refresh non-geometric item changes while retaining measured groups and overflow entries. */
  protected refreshItemStates(): void {
    this._groupsRevision++
    this._dismissMenu()
    for (const layout of this._resolvedLayout.itemLayouts) {
      if (!layout.item) continue
      const next = this._layoutEntry(layout.groupId, layout.item, layout.rect)
      Object.assign(layout, next)
    }
    this._syncInteractiveStateAfterGroupChange()
    this._syncKeyboardItem()
    this._setHoveredItem(this._hoveredItemId)
    this.markNeedsPaint()
  }

  clearGroups(): void {
    if (this._groups.length === 0) return
    this._groupsRevision++
    this._groups = []
    this._syncInteractiveStateAfterGroupChange()
    this.markNeedsLayout()
  }

  itemRect(id: string): Rect | null {
    const item = this._resolvedLayout.itemLayouts.find(candidate => candidate.id === id)
    return item ? { ...item.rect } : null
  }

  [GET_POPUP_ANCHOR_RECT](): Rect {
    return { ...this.globalOffset, ...this.size }
  }

  closeMenu(): void { this._dismissMenu() }
  naturalWidth(context: LayoutContext): number {
    const style = deriveToolbarStyle(context.theme)
    const leading = this._measureGroups('leading', context, style), trailing = this._measureGroups('trailing', context, style)
    return this._slotWidth(leading, style) + this._slotWidth(trailing, style) + (leading.length && trailing.length ? style.sectionGap : 0) + style.padding * 2
  }
  overflowWidth(context: LayoutContext): number {
    const style = deriveToolbarStyle(context.theme)
    return this._overflowButtonWidth(style) + style.padding * 2
  }

  debugState(): {
    visibleLeadingGroupIds: string[]
    visibleTrailingGroupIds: string[]
    overflowGroupIds: string[]
    visibleItemIds: string[]
    openItemId: string
    overflowItemIds: string[]
  } {
    return {
      visibleLeadingGroupIds: this._resolvedLayout.visibleLeading.map(group => group.group.id),
      visibleTrailingGroupIds: this._resolvedLayout.visibleTrailing.map(group => group.group.id),
      overflowGroupIds: Array.from(new Set(this._resolvedLayout.overflowEntries.map(entry => entry.groupId))),
      visibleItemIds: this._resolvedLayout.itemLayouts.map(item => item.id),
      openItemId: this._openItemId,
      overflowItemIds: this._resolvedLayout.overflowEntries.filter(e => !isSeparator(e.item)).map(e => e.item.id),
    }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    if (context.pass === 'measure') {
      this.size = constrainSize(constraints, { width: this.naturalWidth(context), height: deriveToolbarStyle(context.theme).minHeight })
      return
    }
    const style = deriveToolbarStyle(context.theme)
    const measuredLeading = this._measureGroups('leading', context, style)
    const measuredTrailing = this._measureGroups('trailing', context, style)
    const naturalContentWidth = this._slotWidth(measuredLeading, style) +
      this._slotWidth(measuredTrailing, style) +
      (measuredLeading.length > 0 && measuredTrailing.length > 0 ? style.sectionGap : 0)
    const naturalWidth = naturalContentWidth + style.padding * 2
    const widthTarget = constraints.maxWidth === Infinity
      ? naturalWidth
      : Math.min(constraints.maxWidth, naturalWidth)
    const availableContentWidth = Math.max(0, widthTarget - style.padding * 2)

    const previousLayout = JSON.stringify(this._resolvedLayout.itemLayouts.map(i => [i.id, i.rect]))
    const previousKeyboard = this._keyboardItemId
    this._resolvedLayout = this._resolveLayout(measuredLeading, measuredTrailing, availableContentWidth, style)
    const desiredWidth = this._resolvedLayout.leftWidth +
      this._resolvedLayout.rightWidth +
      (this._resolvedLayout.leftWidth > 0 && this._resolvedLayout.rightWidth > 0 ? style.sectionGap : 0) +
      style.padding * 2
    const desiredHeight = Math.max(style.minHeight, this._resolvedLayout.contentHeight + style.padding * 2)
    this.size = constrainSize(constraints, { width: desiredWidth, height: desiredHeight })
    this._positionItems(style)
    if (previousLayout !== JSON.stringify(this._resolvedLayout.itemLayouts.map(i => [i.id, i.rect]))) {
      this._pressedItemId = ''
      if (this._openItemId) this._dismissMenu()
      if (!this.itemRect(this._hoveredItemId)) this._setHoveredItem('')
      if (this._resolvedLayout.overflowEntries.some(e => e.item.id === previousKeyboard)) this._keyboardItemId = OVERFLOW_ITEM_ID
    }
    this._syncKeyboardItem()
    if (this._hoverPosition && !this._openItemId && !this.isDisabled && this.visible) {
      const hit = this._itemAt(this._hoverPosition)
      this._setHoveredItem(hit && (hit.interactive || hit.tooltip) ? hit.id : '', this._hoverPosition)
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const style = deriveToolbarStyle(context.theme)
    const dl = new DrawList(context)
    if (!this.embeddedStrip || deriveComponentPolicy(context.theme).chrome !== 'glass') dl.fillAndStrokeRect(
      offset.x,
      offset.y,
      this.size.width,
      this.size.height,
      style.backgroundColor,
      style.borderWidth > 0 ? style.borderColor : undefined,
      style.borderWidth,
      style.borderRadius,
      surfaceFinish(context.theme, 'glass', this.isDisabled),
    )

    for (const layout of this._resolvedLayout.itemLayouts) {
      const x = offset.x + layout.rect.x
      const y = offset.y + layout.rect.y
      const item = layout.item
      if (layout.overflowButton) {
        const state = this._itemState(layout)
        this._paintActionShell(context, dl, style, layout, x, y, state)
        this._paintItemContent(
          context,
          style,
          x,
          y,
          layout.rect,
          style.overflowLabel,
          'chevron-down',
          undefined,
          resolveTextColor(style.itemText, state),
        )
        if (this.isFocusVisible && !this.isDisabled && !layout.disabled && layout.id === this._keyboardItemId) {
          paintFocusRing(dl, style.focusedBorder, x, y, layout.rect.width, layout.rect.height, style.itemRadius)
        }
        continue
      }
      if (!item) continue
      if (isSeparator(item)) {
        const lineX = x + layout.rect.width / 2
        const inset = style.separatorInset
        dl.line(lineX, y + inset, lineX, y + layout.rect.height - inset, style.separatorColor, 1)
        continue
      }
      const state = this._itemState(layout)
      const variant = item.kind === 'button' ? item.variant : undefined
      const itemStyle = variant && variant !== 'default' ? deriveToolbarButtonStyle(context.theme, variant) : style
      this._paintActionShell(context, dl, itemStyle, layout, x, y, state)
      const icon = item.icon
      const label = item.label
      const arrow = isDropdown(item) ? 'chevron-down' as IconName : undefined
      this._paintItemContent(context, itemStyle, x, y, layout.rect, label, icon, arrow,
        resolveTextColor(itemStyle.itemText, state), item.showLabel !== false || !icon, variant === 'link')
      if (this.isFocusVisible && !this.isDisabled && !layout.disabled && layout.id === this._keyboardItemId) {
        paintFocusRing(dl, style.focusedBorder, x, y, layout.rect.width, layout.rect.height, style.itemRadius)
      }
    }
  }

  onPointerDown(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this.isDisabled) return
    const hit = this._itemAt(event.position)
    if (!hit || !hit.interactive) {
      this._setHoveredItem('')
      this._pressedItemId = ''
      return
    }
    const target = this.buttonIdentity(hit.id)
    if (this._onActionRequest?.(hit.id, 'pointer') === false) { event.preventActivation?.(); return }
    if (!this.preservesCurrentFocusOnPointerDown) this.requestFocus()
    if (!this.visible || this.isDisabled || this._disposed || target !== this.buttonIdentity(hit.id)) return
    this._keyboardItemId = hit.id
    this._setHoveredItem(hit.id, event.position)
    if (this._openItemId && hit.id === this._openItemId) {
      this._dismissMenu()
      this._pressedItemId = ''
      this.markNeedsPaint()
      return
    }
    if (this._currentItem(hit.id) || hit.overflowButton) this._pressedItemId = hit.id
    this.markNeedsPaint()
  }

  onPointerUp(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this.isDisabled) {
      this._pressedItemId = ''
      return
    }
    const hit = this._itemAt(event.position)
    const shouldActivate = !!hit && hit.id === this._pressedItemId && hit.interactive
    const pressedItemId = this._pressedItemId
    this._pressedItemId = ''
    if (!shouldActivate) {
      this.markNeedsPaint()
      return
    }
    const target = this._resolvedLayout.itemLayouts.find(item => item.id === pressedItemId)
    if (target) this._activateItem(target, 'pointer')
    this.markNeedsPaint()
  }

  onPointerMove(event: PointerEvent): void {
    if (this._disposed || this.isDisabled || !this.visible) return
    let hit = this._itemAt(event.position)
    if (!hit || (!hit.interactive && !hit.tooltip)) {
      this._setHoveredItem('', event.position)
      return
    }
    if (hit.interactive && this._openItemId && hit.id !== this._openItemId && (hit.overflowButton || isDropdown(hit.item!))) {
      const revision = this._groupsRevision
      this._openMenuForLayout(hit)
      if (this._disposed || this.isDisabled || !this.visible || revision !== this._groupsRevision) return
      hit = this._itemAt(event.position)
    }
    this._setHoveredItem(hit && (hit.interactive || hit.tooltip) ? hit.id : '', event.position)
  }

  onPointerCancel(_event: PointerEvent): void {
    this.resetPointerInteraction()
  }

  onPointerLeave(_event: PointerEvent): void {
    this.resetPointerInteraction()
  }

  protected buttonIdentity(id: string): unknown {
    const item = this._currentItem(id)
    return item?.kind === 'button' ? item.onClick : item
  }

  protected get pressedItemId(): string { return this._pressedItemId }

  protected cancelItemPress(): void {
    this._pressedItemId = ''
    this.markNeedsPaint()
  }

  protected resetPointerInteraction(): void {
    this._hoverPosition = undefined
    this._pressedItemId = ''
    this._setHoveredItem('')
    this.markNeedsPaint()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled) return false
    const items = this._keyboardOrder()
    if (items.length === 0) return false
    const currentIndex = Math.max(0, items.findIndex(item => item.id === this._keyboardItemId))
    const moveTo = (index: number): boolean => {
      this._keyboardItemId = items[index]!.id
      this.markNeedsPaint()
      return true
    }

    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault()
        return moveTo((currentIndex - 1 + items.length) % items.length)
      case 'ArrowRight':
        event.preventDefault()
        return moveTo((currentIndex + 1) % items.length)
      case 'Home':
        event.preventDefault()
        return moveTo(0)
      case 'End':
        event.preventDefault()
        return moveTo(items.length - 1)
      case 'Enter':
      case ' ':
      case 'ArrowDown': {
        const target = items[currentIndex]!
        if (this.preservesCurrentFocusOnPointerDown && event.key === 'ArrowDown' && !target.overflowButton && target.item?.kind !== 'dropdown') return false
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) return true
        event.preventDefault()
        this._activateItem(target, 'keyboard')
        return true
      }
      case 'Escape':
        if (!this._openItemId) return false
        event.preventDefault()
        this._dismissMenu()
        return true
      default:
        return false
    }
  }

  override dispose(): void {
    this._disposed = true
    if (this._hoveredItemId) TooltipService.currentOrNull?.hide()
    this._dismissMenu()
    super.dispose()
  }

  override detach(): void { this.resetPointerInteraction(); this._dismissMenu(); super.detach() }
  protected override onVisibilityChanged(visible: boolean): void {
    if (!visible) {
      this.resetPointerInteraction()
      this._dismissMenu()
    }
    super.onVisibilityChanged(visible)
  }

  protected override onFocusChanged(focused: boolean): void {
    if (focused) {
      this._syncKeyboardItem()
      return
    }
    this.resetPointerInteraction()
  }

  protected override onDisabledStateChanged(disabled: boolean, _previous: ControlInteractionSnapshot): void {
    if (!disabled) return
    this._dismissMenu()
    this.resetPointerInteraction()
    this._keyboardItemId = ''
  }

  private _measureGroups(slot: ToolbarSlot, context: LayoutContext, style: ToolbarStyleTokens): ToolbarMeasuredGroup[] {
    return this._groups
      .filter(group => group.slot === slot && group.visible !== false)
      .map(group => {
        const items = group.items
          .filter(item => this._isItemVisible(item))
          .map(item => ({ item, width: this._measureItem(item, context, style) }))
        const visibleItems = items.filter(entry => entry.width > 0)
        const width = visibleItems.reduce((total, entry, index) => total + entry.width + (index > 0 ? style.itemSpacing : 0), 0)
        return { group, items: visibleItems, width }
      })
      .filter(group => group.items.length > 0)
  }

  private _measureItem(item: ToolbarItem, context: LayoutContext, style: ToolbarStyleTokens): number {
    if (isSeparator(item)) return style.separatorWidth
    const showLabel = item.showLabel !== false || !item.icon
    const labelWidth = showLabel ? TextMeasurer.measureWidth(item.label, style.fontSize, style.fontFamily) : 0
    if (!showLabel && item.icon && !isDropdown(item)) {
      return this.embeddedStrip ? style.itemIconOnlyWidth + style.itemPaddingX * 2 : style.itemIconOnlyWidth
    }
    let width = style.itemPaddingX * 2 + labelWidth
    if (item.icon) width += style.iconSize + (showLabel ? style.iconGap : 0)
    if (isDropdown(item)) width += style.dropdownGap + style.iconSize
    return Math.max(style.itemMinWidth, Math.ceil(width))
  }

  private _overflowButtonWidth(style: ToolbarStyleTokens): number {
    const labelWidth = TextMeasurer.measureWidth(style.overflowLabel, style.fontSize, style.fontFamily)
    return Math.max(style.itemMinWidth, Math.ceil(style.itemPaddingX * 2 + labelWidth + style.dropdownGap + style.iconSize))
  }

  private _slotWidth(groups: readonly ToolbarMeasuredGroup[], style: ToolbarStyleTokens): number {
    if (groups.length === 0) return 0
    return groups.reduce((total, group, index) => total + group.width + (index > 0 ? style.sectionGap : 0), 0)
  }

  private _fitsLayout(
    leading: readonly ToolbarMeasuredGroup[],
    trailing: readonly ToolbarMeasuredGroup[],
    includeOverflowButton: boolean,
    availableWidth: number,
    style: ToolbarStyleTokens,
  ): boolean {
    const leftWidth = this._slotWidth(leading, style)
    const rightGroupWidth = this._slotWidth(trailing, style)
    const rightWidth = rightGroupWidth + (includeOverflowButton ? this._overflowButtonWidth(style) + (rightGroupWidth > 0 ? style.sectionGap : 0) : 0)
    const clusterGap = leftWidth > 0 && rightWidth > 0 ? style.sectionGap : 0
    return leftWidth + rightWidth + clusterGap <= availableWidth
  }

  private _resolveLayout(
    leading: ToolbarMeasuredGroup[],
    trailing: ToolbarMeasuredGroup[],
    availableWidth: number,
    style: ToolbarStyleTokens,
  ): ToolbarResolvedLayout {
    const normalize = (items: ToolbarMeasuredItem[]): ToolbarMeasuredItem[] => {
      const result: ToolbarMeasuredItem[] = []
      for (const entry of items) {
        if (isSeparator(entry.item) && (!result.length || isSeparator(result[result.length - 1]!.item))) continue
        result.push(entry)
      }
      if (result.length && isSeparator(result[result.length - 1]!.item)) result.pop()
      return result
    }
    const project = (group: ToolbarMeasuredGroup, items: ToolbarMeasuredItem[]): ToolbarMeasuredGroup => {
      items = normalize(items)
      return { group: group.group, items, width: items.reduce((sum, entry, index) => sum + entry.width + (index ? style.itemSpacing : 0), 0) }
    }
    const visibleLeading = leading.map(g => project(g, [...g.items])).filter(g => g.items.length)
    const visibleTrailing = trailing.map(g => project(g, [...g.items])).filter(g => g.items.length)
    if (!this._fitsLayout(visibleLeading, visibleTrailing, false, availableWidth, style)) {
      // An individually oversized command must not evict all its normal siblings.
      const itemBudget = Math.max(0, availableWidth - this._overflowButtonWidth(style) - style.sectionGap)
      for (const groups of [visibleLeading, visibleTrailing]) {
        for (let i = groups.length - 1; i >= 0; i--) {
          const group = groups[i]!
          if (group.group.overflow !== 'group') groups[i] = project(group, group.items.filter(e => isSeparator(e.item) || e.width <= itemBudget))
          if (!groups[i]!.items.length) groups.splice(i, 1)
        }
      }
      const remove = (groups: ToolbarMeasuredGroup[], trailing: boolean) => {
        const index = trailing ? 0 : groups.length - 1, group = groups[index]!
        if (group.group.overflow === 'group') { groups.splice(index, 1); return }
        const items = [...group.items]
        if (trailing) items.shift(); else items.pop()
        const next = project(group, items)
        if (next.items.length) groups[index] = next; else groups.splice(index, 1)
      }
      while (visibleLeading.length && !this._fitsLayout(visibleLeading, visibleTrailing, true, availableWidth, style)) remove(visibleLeading, false)
      while (visibleTrailing.length && !this._fitsLayout(visibleLeading, visibleTrailing, true, availableWidth, style)) remove(visibleTrailing, true)
    }
    // Generate menu order from source order, never from the removal sequence.
    const visibleItems = new Set([...visibleLeading, ...visibleTrailing].flatMap(g => g.items.map(e => e.item)))
    const overflowEntries: ToolbarOverflowEntry[] = [...leading, ...trailing].flatMap(g =>
      normalize(g.items.filter(e => !visibleItems.has(e.item))).map(e => ({ groupId: g.group.id, item: e.item })))

    const hasOverflow = overflowEntries.length > 0
    const leftWidth = this._slotWidth(visibleLeading, style)
    const trailingWidth = this._slotWidth(visibleTrailing, style)
    const rightWidth = trailingWidth + (hasOverflow ? this._overflowButtonWidth(style) + (trailingWidth > 0 ? style.sectionGap : 0) : 0)
    const itemLayouts: ToolbarItemLayout[] = []
    const contentHeight = style.itemHeight

    return {
      visibleLeading,
      visibleTrailing,
      overflowEntries,
      itemLayouts,
      leftWidth,
      rightWidth,
      contentHeight,
    }
  }

  private _positionItems(style: ToolbarStyleTokens): void {
    this._resolvedLayout.itemLayouts = []
    const itemHeight = style.itemHeight
    const itemY = style.padding + (this.size.height - style.padding * 2 - itemHeight) / 2
    const contentLeft = style.padding
    const contentRight = Math.max(contentLeft, this.size.width - style.padding)
    const clampRect = (x: number, width: number): Rect => {
      const clampedX = Math.max(contentLeft, Math.min(x, contentRight))
      return {
        x: clampedX,
        y: itemY,
        width: Math.max(0, Math.min(width, contentRight - clampedX)),
        height: itemHeight,
      }
    }
    let leadingX = style.padding

    const appendGroup = (group: ToolbarMeasuredGroup, startX: number): number => {
      let cursorX = startX
      for (let i = 0; i < group.items.length; i++) {
        const entry = group.items[i]!
        this._resolvedLayout.itemLayouts.push(this._layoutEntry(group.group.id, entry.item, clampRect(cursorX, entry.width)))
        cursorX += entry.width
        if (i < group.items.length - 1) cursorX += style.itemSpacing
      }
      return cursorX
    }

    for (let i = 0; i < this._resolvedLayout.visibleLeading.length; i++) {
      const group = this._resolvedLayout.visibleLeading[i]!
      leadingX = appendGroup(group, leadingX)
      if (i < this._resolvedLayout.visibleLeading.length - 1) leadingX += style.sectionGap
    }

    let rightX = this.size.width - style.padding - this._resolvedLayout.rightWidth
    for (let i = 0; i < this._resolvedLayout.visibleTrailing.length; i++) {
      const group = this._resolvedLayout.visibleTrailing[i]!
      rightX = appendGroup(group, rightX)
      if (i < this._resolvedLayout.visibleTrailing.length - 1) rightX += style.sectionGap
    }

    if (this._resolvedLayout.overflowEntries.length > 0) {
      if (this._resolvedLayout.visibleTrailing.length > 0) rightX += style.sectionGap
      this._resolvedLayout.itemLayouts.push({
        id: OVERFLOW_ITEM_ID,
        rect: clampRect(rightX, this._overflowButtonWidth(style)),
        item: null,
        groupId: OVERFLOW_ITEM_ID,
        disabled: false,
        interactive: true,
        tooltip: '更多命令',
        overflowButton: true,
      })
    }
  }

  private _layoutEntry(groupId: string, item: ToolbarItem, rect: Rect): ToolbarItemLayout {
    return {
      id: item.id,
      rect,
      item,
      groupId,
      disabled: !!item.disabled,
      interactive: !isSeparator(item) && !item.disabled,
      tooltip: isActionItem(item) ? item.tooltip ?? (item.disabled || item.showLabel === false ? item.label : '') : '',
    }
  }

  private _itemRectGlobal(rect: Rect): Rect {
    const global = this.globalOffset
    return { x: global.x + rect.x, y: global.y + rect.y, width: rect.width, height: rect.height }
  }

  private _itemAt(point: Offset): ToolbarItemLayout | null {
    return this._resolvedLayout.itemLayouts.find(item => {
      const rect = this._itemRectGlobal(item.rect)
      return point.x >= rect.x &&
        point.x <= rect.x + rect.width &&
        point.y >= rect.y &&
        point.y <= rect.y + rect.height
    }) ?? null
  }

  protected isItemExecuting(_id: string): boolean { return false }

  private _keyboardOrder(): ToolbarItemLayout[] {
    if (this.isDisabled) return []
    // While a command runs, Enter must not jump to a different command.
    // Arrow navigation may still move away from the temporarily busy item.
    return this._resolvedLayout.itemLayouts.filter(item => item.interactive ||
      (this.isFocused && item.id === this._keyboardItemId && this.isItemExecuting(item.id)))
  }

  private _syncKeyboardItem(): void {
    const items = this._keyboardOrder()
    if (items.length === 0) {
      this._keyboardItemId = ''
      return
    }
    if (items.some(item => item.id === this._keyboardItemId)) return
    this._keyboardItemId = items[0]!.id
  }

  private _setHoveredItem(id: string, position?: Offset): void {
    const item = id ? this._resolvedLayout.itemLayouts.find(candidate => candidate.id === id) : undefined
    const tooltip = item?.tooltip || undefined
    if (position) this._hoverPosition = position
    const service = TooltipService.currentOrNull
    if (id === this._hoveredItemId && tooltip === this.tooltip) {
      if (id && position) service?.updatePos(position)
      return
    }
    const pos = this._hoverPosition
    if (service instanceof TooltipManager) {
      if (id && pos && tooltip) service.showForTarget(this, tooltip, pos, 250)
      else service.hideForTarget(this)
    } else {
      if (this._hoveredItemId) service?.hide()
      if (id && pos && tooltip) service?.show(tooltip, pos)
    }
    this._hoveredItemId = id
    this.tooltip = tooltip
    this.tooltipDelay = tooltip ? 250 : undefined
    this.markNeedsPaint()
  }

  private _itemState(layout: ToolbarItemLayout): InteractionStateInput {
    return {
      disabled: this.isDisabled || layout.disabled,
      pressed: this._pressedItemId === layout.id,
      selected: layout.id === this._openItemId ||
        Boolean(layout.item && isToggle(layout.item) && layout.item.checked),
      hovered: layout.interactive && this._hoveredItemId === layout.id,
    }
  }

  private _paintActionShell(
    context: PaintContext,
    dl: DrawList,
    style: ToolbarStyleTokens,
    layout: ToolbarItemLayout,
    x: number,
    y: number,
    state: InteractionStateInput,
  ): void {
    const bg = resolveBgColor(style.itemBg, state)
    const disabled = typeof state === 'string' ? state === 'disabled' : state.disabled === true
    const pressed = !disabled && (typeof state === 'string' ? state === 'pressed' : state.pressed === true)
    const selected = !disabled && (typeof state === 'string' ? state === 'selected' : state.selected === true)
    const hovered = !disabled && (typeof state === 'string' ? state === 'hovered' : state.hovered === true)
    const borderColor = pressed
      ? style.pressedBorder
      : selected
        ? style.selectedBorder
        : hovered
          ? style.hoveredBorder
          : undefined
    if (bg.a > 0 || borderColor) {
      dl.fillAndStrokeRect(
        x,
        y,
        layout.rect.width,
        layout.rect.height,
        bg,
        borderColor,
        borderColor ? 1 : 0,
        style.itemRadius,
        surfaceFinish(context.theme, pressed ? 'inset' : 'selection', disabled),
      )
    }
    if (layout.item?.kind === 'toggle' && layout.item.checked === 'mixed') {
      dl.line(x + style.itemPaddingX, y + layout.rect.height - 3, x + layout.rect.width - style.itemPaddingX, y + layout.rect.height - 3, resolveTextColor(style.itemText, state), 2)
    }
  }

  private _paintItemContent(
    context: PaintContext,
    style: ToolbarStyleTokens,
    x: number,
    y: number,
    rect: Rect,
    label: string,
    icon?: IconName,
    arrow?: IconName,
    textColor = style.itemText.text,
    showLabel = true,
    underline = false,
  ): void {
    if (rect.width <= 0 || rect.height <= 0) return
    const dl = new DrawList(context)
    dl.pushClip(x, y, rect.width, rect.height)
    const labelWidth = showLabel ? TextMeasurer.measureWidth(label, style.fontSize, style.fontFamily) : 0
    const glyphSize = this.embeddedStrip && !showLabel
      ? Math.max(0, Math.min(rect.width - style.itemPaddingX * 2, rect.height - 4, style.fontSize + 4))
      : style.iconSize
    const iconWidth = icon ? glyphSize + (showLabel ? style.iconGap : 0) : 0
    const arrowWidth = arrow ? style.dropdownGap + style.iconSize : 0
    const contentWidth = labelWidth + iconWidth + arrowWidth
    let cursorX = x + Math.max(style.itemPaddingX, Math.round((rect.width - contentWidth) / 2))

    if (icon) {
      paintIconGlyph(context, {
        name: icon,
        x: cursorX,
        y: y + (rect.height - glyphSize) / 2,
        size: glyphSize,
        color: textColor,
      })
      cursorX += iconWidth
    }

    if (showLabel) {
      dl.fillText(
        label,
        cursorX,
        y + rect.height / 2,
        textColor,
        style.fontSize,
        style.fontFamily,
        'left',
        'middle',
      )
      if (underline && labelWidth > 0) {
        const lineY = y + Math.min(rect.height - 3, (rect.height + style.fontSize) / 2 + 1)
        dl.line(cursorX, lineY, cursorX + labelWidth, lineY, textColor, 1)
      }
      cursorX += labelWidth
    }

    if (arrow) {
      cursorX += style.dropdownGap
      paintIconGlyph(context, {
        name: arrow,
        x: cursorX,
        y: y + (rect.height - style.iconSize) / 2,
        size: style.iconSize,
        color: textColor,
      })
    }
    dl.popClip()
  }

  private _activateItem(layout: ToolbarItemLayout, source: ToolbarActionSource = 'pointer'): void {
    if (!layout.interactive || this.isDisabled || !this.visible) return
    if (layout.overflowButton || (layout.item && isDropdown(layout.item))) {
      this._openMenuForLayout(layout, source)
      return
    }
    if (this._onActionRequest?.(layout.id, source) === false) return
    const item = this._currentItem(layout.id)
    if (!item || !isActionItem(item) || isDropdown(item)) return
    this._dismissMenu()
    if (isToggle(item)) {
      this._change(item, source)
      return
    }
    this._click(item, source)
  }

  protected get reportButtonSource(): boolean { return this._reportActionSource }

  private _click(item: ToolbarButtonItem, source: ToolbarActionSource): void {
    if (this.reportButtonSource) item.onClick?.(source); else item.onClick?.()
  }
  private _change(item: ToolbarToggleItem, source: ToolbarActionSource): void {
    if (this._reportActionSource) item.onChange?.(item.checked !== true, source); else item.onChange?.(item.checked !== true)
  }
  private _select(item: ToolbarDropDownItem, key: string, source: ToolbarActionSource): void {
    if (this._reportActionSource) item.onSelect?.(key, source); else item.onSelect?.(key)
  }

  private _openMenuForLayout(layout: ToolbarItemLayout, source: ToolbarActionSource = 'pointer'): void {
    if (this._disposed || this.isDisabled || !this.visible || !layout.interactive) return
    const revision = this._groupsRevision
    if (this._onActionRequest?.(layout.id, source) === false ||
        this._disposed || this.isDisabled || !this.visible || revision !== this._groupsRevision ||
        !this._resolvedLayout.itemLayouts.includes(layout)) return
    this._dismissMenu()
    const menu = this._menuSpecForLayout(layout)
    if (!menu) return

    const proxy: Popup = {
      hitTest: point => this._toolbarHitTest(point),
      close: () => {
        if (this._popupProxy === proxy) {
          this._popupProxy = null
          this._rootPopup = null
          this._openItemId = ''
          this._setHoveredItem('')
          this.markNeedsPaint()
        }
      },
      onPointerDown: event => {
        const hit = this._itemAt(event.position)
        if (!hit || !hit.interactive) {
          this._dismissMenu()
          return
        }
        this._keyboardItemId = hit.id
        if (hit.id === this._openItemId) {
          this._dismissMenu()
          return
        }
        if (hit.overflowButton || (hit.item && isDropdown(hit.item))) {
          this._openMenuForLayout(hit)
        } else {
          this._dismissMenu()
          this._activateItem(hit)
        }
      },
      onPointerMove: event => this.onPointerMove(event),
    }

    PopupManager.instance.open(proxy, { owner: this })
    this._popupProxy = proxy
    this._openItemId = layout.id
    let selectionSource = source

    const rootPopup = new MenuPopup({
      items: menu.items,
      owner: this,
      parent: proxy,
      position: (_popupContext, metrics) => {
        const rect = this._itemRectGlobal(layout.rect)
        const startX = rect.x
        const endAlignedX = rect.x + rect.width - metrics.menuWidth
        const maxX = metrics.bounds.x + metrics.bounds.width - metrics.menuWidth - 4
        const x = startX <= maxX ? startX : endAlignedX
        return { x, y: rect.y + rect.height }
      },
      bounds: popupContext => this._popupBounds(popupContext),
      onSelectRequest: (_key, nextSource) => { selectionSource = nextSource; return true },
      onSelect: key => {
        try {
          menu.onSelect(key, selectionSource)
        } finally {
          this._dismissMenu()
        }
      },
      onClose: () => {
        if (this._rootPopup === rootPopup) this._rootPopup = null
      },
    })

    this._rootPopup = rootPopup
    rootPopup.open()
    this.markNeedsPaint()
  }

  private _isItemVisible(item: ToolbarItem): boolean {
    return item.visible !== false && (!this._quickAccessIds || this._quickAccessIds.has(item.id))
  }

  private _currentItem(id: string): ToolbarItem | undefined {
    const item = this._groups.filter(g => g.visible !== false).flatMap(g => g.items).find(i => i.id === id)
    return item && this._isItemVisible(item) && !item.disabled ? item : undefined
  }

  private _menuSpecForLayout(layout: ToolbarItemLayout): { items: ContextMenuEntry[]; onSelect: (key: string, source?: ToolbarActionSource) => void } | null {
    const revision = this._groupsRevision
    const menuRevision = this._menuRevision
    const allowed = (id: string, source: ToolbarActionSource) => menuRevision === this._menuRevision && revision === this._groupsRevision && !this.isDisabled && this.visible
      && !!this._currentItem(id) && this._onActionRequest?.(id, source) !== false
      && menuRevision === this._menuRevision && revision === this._groupsRevision && !this.isDisabled && !!this._currentItem(id)
    if (layout.overflowButton) {
      const overflowEntries = this._resolvedLayout.overflowEntries
      const keyMap = new Map<string, ToolbarOverflowEntry>()
      const dropdownKeyMap = new Map<string, ToolbarDropDownItem>()
      const items: ContextMenuEntry[] = []
      let currentGroupId = ''
      for (const entry of overflowEntries) {
        if (entry.groupId !== currentGroupId) {
          if (items.length > 0) items.push({ separator: true })
          const label = this._groups.find(group => group.id === entry.groupId)?.label
          if (label) items.push({ key: `group:${entry.groupId}`, label, disabled: true })
          currentGroupId = entry.groupId
        }
        if (isSeparator(entry.item)) {
          items.push({ separator: true })
          continue
        }
        const menuKey = `item:${entry.item.id}`
        keyMap.set(menuKey, entry)
        if (isDropdown(entry.item)) {
          collectContextMenuKeys(entry.item.items, entry.item, dropdownKeyMap)
          items.push({
            key: menuKey,
            label: entry.item.label,
            icon: entry.item.icon,
            disabled: !!entry.item.disabled,
            items: entry.item.items,
          })
          continue
        }
        items.push({
          key: menuKey,
          label: entry.item.label,
          icon: entry.item.icon,
          danger: entry.item.kind === 'button' && entry.item.variant === 'danger',
          checked: isToggle(entry.item) ? entry.item.checked : undefined,
          disabled: !!entry.item.disabled,
        })
      }
      return {
        items,
        onSelect: (key, source = 'pointer') => {
          const dropdown = dropdownKeyMap.get(key)
          if (dropdown) {
            if (allowed(dropdown.id, source)) this._select(dropdown, key, source)
            return
          }
          const entry = keyMap.get(key)
          if (!entry || !isActionItem(entry.item) || !allowed(entry.item.id, source)) return
          if (isDropdown(entry.item)) return
          if (isToggle(entry.item)) {
            this._change(entry.item, source)
            return
          }
          this._click(entry.item, source)
        },
      }
    }

    const item = layout.item
    if (!item || !isDropdown(item)) return null
    return {
      items: item.items,
      onSelect: (key, source = 'pointer') => { if (allowed(item.id, source)) this._select(item, key, source) },
    }
  }

  private _dismissMenu(): void {
    this._menuRevision++
    const proxy = this._popupProxy
    const root = this._rootPopup
    if (proxy) {
      PopupManager.instance.dismiss(proxy)
      proxy.close()
    } else if (root) {
      root.dismiss()
    }
    this._popupProxy = null
    this._rootPopup = null
    this._openItemId = ''
    this.markNeedsPaint()
  }

  private _toolbarHitTest(point: Offset): boolean {
    const global = this.globalOffset
    return point.x >= global.x &&
      point.x <= global.x + this.size.width &&
      point.y >= global.y &&
      point.y <= global.y + this.size.height
  }

  private _popupBounds(popupContext: PopupContext): Rect {
    return popupViewportRect(popupContext)
  }

  private _syncInteractiveStateAfterGroupChange(): void {
    const visibleIds = new Set(
      this._groups.filter(group => group.visible !== false).flatMap(group => group.items.filter(item => this._isItemVisible(item)).map(item => item.id)),
    )
    if (!visibleIds.has(this._hoveredItemId)) this._setHoveredItem('')
    if (this._pressedItemId && this._pressedItemId !== OVERFLOW_ITEM_ID &&
      !this._currentItem(this._pressedItemId)) this.cancelItemPress()
    if (!visibleIds.has(this._keyboardItemId)) this._keyboardItemId = ''
    if (!visibleIds.has(this._openItemId)) this._dismissMenu()
  }
}
