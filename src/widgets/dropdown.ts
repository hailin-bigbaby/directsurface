import { paintFocusOutline } from '../rendering/focus_ring'
import { deriveComponentPolicy } from '../theme/component_policy'
import { isImeCompositionKey } from '../core/keyboard_event'
// Dropdown/Select: 下拉选择组件
// 架构：触发器（RenderComboBox）+ 独立弹出层（DropdownPopup）
// DropdownPopup 通过 PopupManager 管理，与字段布局树解耦

import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import {
  paintVBar,
  resolveScrollbarGeometry,
  type ScrollbarGeometry,
} from '../rendering/scrollbar'
import { TextInputController } from '../core/text_input_controller'
import { SingleLineTextInput } from '../core/single_line_text_input'
import { SearchFieldSession } from './search_field_session'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { paintSingleLineEditableText } from '../rendering/single_line_text_renderer'
import { paintSingleLineText } from '../rendering/text_painter'
import { paintIconGlyph } from './icon'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import {
  deriveDropdownStyle,
  derivePopupStyle,
  deriveScrollbarStyle,
  deriveTextInputStyle,
  resolveBgColor,
  resolveTextColor,
} from '../theme/component_styles'
import { constrainSize, RenderObject } from '../core/render_object'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { HitTestResult, isPrimaryPointerButton, type PointerEvent as PopupPointerEvent, type WheelPointerEvent } from '../gestures/hit_test'
import { pointerKey } from '../gestures/pointer_identity'
import { OptionRowScroll } from './option_row_scroll'
import { DisposableBag, runCleanupSteps, type DisposeFn } from '../core/disposable'
import { FocusManager, FocusRegistration, type Focusable } from '../core/focus_manager'
import { PopupManager, popupViewportRect, type PopupContext } from '../core/popup_manager'
import { PopupShell } from '../core/popup_shell'
import {
  GET_POPUP_ANCHOR_RECT,
  type PopupAnchor,
  type PopupAnchorTarget,
  resolvePopupAnchorTarget,
  resolvePopupAnchorRect,
} from '../core/popup_anchor'
import { drawPopupPanel } from '../rendering/popup_painter'
import { TextMeasurer } from '../core/text_measurer'
import { ellipsizeText } from '../core/text_overflow'
import { PopupTextInput } from './popup_text_input'
import { TooltipService } from './tooltip'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorValueChangeListener,
} from './value_editor'
import {
  formFieldPaintContext,
  pointInField,
  pointInFormFieldRect,
  type FormFieldStatus,
} from './form_field_shell'
import { layoutDropdownTrigger, paintTriggerFieldShell, triggerPaintBounds } from './trigger_field_shell'

export interface DropdownOption {
  value: string
  label: string
  group?: string
  disabled?: boolean
}

export interface DropdownPopupSizingOptions {
  minPopupWidth?: number
  maxPopupWidth?: number
}

export interface DropdownPopupLayout {
  rect: { x: number; y: number; w: number; h: number }
  visibleRows: number
}

const DROPDOWN_POPUP_VIEWPORT_PADDING = 8
const DEFAULT_DROPDOWN_POPUP_MAX_WIDTH = 560

export function resolveDropdownPopupLayout(opts: {
  context: PopupContext
  anchorRect: { x: number; y: number; w: number; h: number }
  desiredWidth: number
  rowCount: number
  maxVisibleRows: number
  rowHeight: number
  extraHeight: number
  minPopupWidth?: number
  maxPopupWidth?: number
}): DropdownPopupLayout {
  const viewport = popupViewportRect(opts.context)
  const viewportW = Number.isFinite(viewport.width) ? viewport.width : 9999
  const viewportH = Number.isFinite(viewport.height) ? viewport.height : 9999
  const viewportX = Number.isFinite(viewport.x) ? viewport.x : 0
  const viewportY = Number.isFinite(viewport.y) ? viewport.y : 0
  const viewportMaxW = Math.max(48, viewportW - DROPDOWN_POPUP_VIEWPORT_PADDING * 2)
  const mode = deriveComponentPolicy(opts.context.theme).popupWidth
  const anchor = opts.anchorRect.w
  const content = opts.desiredWidth
  const preferred = mode === 'anchor' ? anchor : mode === 'content' ? content : Math.max(anchor, content)
  const automaticLimit = mode === 'content' ? DEFAULT_DROPDOWN_POPUP_MAX_WIDTH
    : Math.max(anchor, DEFAULT_DROPDOWN_POPUP_MAX_WIDTH)
  const w = Math.min(Math.max(48, opts.minPopupWidth ?? 0, preferred),
    viewportMaxW, Math.max(48, opts.maxPopupWidth ?? automaticLimit))
  let x = opts.anchorRect.x
  if (x + w > viewportX + viewportW - DROPDOWN_POPUP_VIEWPORT_PADDING) {
    x = viewportX + viewportW - DROPDOWN_POPUP_VIEWPORT_PADDING - w
  }
  x = Math.max(viewportX + DROPDOWN_POPUP_VIEWPORT_PADDING, x)

  const maxRows = opts.rowCount > 0
    ? Math.max(1, Math.min(opts.rowCount, Math.max(1, Math.floor(opts.maxVisibleRows))))
    : 0
  const desiredH = maxRows * opts.rowHeight + opts.extraHeight
  const anchorGap = 4
  const downY = opts.anchorRect.y + opts.anchorRect.h + anchorGap
  const downSpace = Math.max(0, viewportY + viewportH - DROPDOWN_POPUP_VIEWPORT_PADDING - downY)
  const upSpace = Math.max(0, opts.anchorRect.y - (viewportY + DROPDOWN_POPUP_VIEWPORT_PADDING) - anchorGap)
  const preferDown = desiredH <= downSpace || downSpace >= upSpace
  const availableH = preferDown ? downSpace : upSpace
  const availableRows = opts.rowHeight > 0
    ? Math.floor((availableH - opts.extraHeight) / opts.rowHeight)
    : maxRows
  const visibleRows = opts.rowCount > 0
    ? Math.max(1, Math.min(maxRows, availableRows > 0 ? availableRows : 1))
    : 0
  const h = visibleRows * opts.rowHeight + opts.extraHeight
  let y = preferDown ? downY : opts.anchorRect.y - anchorGap - h
  if (y + h > viewportY + viewportH - DROPDOWN_POPUP_VIEWPORT_PADDING) {
    y = viewportY + viewportH - DROPDOWN_POPUP_VIEWPORT_PADDING - h
  }
  y = Math.max(viewportY + DROPDOWN_POPUP_VIEWPORT_PADDING, y)

  return { rect: { x, y, w, h }, visibleRows }
}

// ---- DropdownPopup: 独立弹出层，不属于任何 widget 树 ----

export class DropdownPopup extends PopupShell {
  private _options: DropdownOption[] = []
  private _filteredOptions: DropdownOption[] = []
  private _widthCache?: {
    options: DropdownOption[]
    labels: string[]
    fontSize: number
    fontFamily: string
    revision: number
    width: number
  }
  private _layoutCache?: { keys: readonly unknown[]; layout: DropdownPopupLayout }
  private _paintedLayout?: DropdownPopupLayout
  private _anchor?: PopupAnchor
  private _hoveredValue = ''
  private _keyboardIndex = -1
  private _searchText = ''
  private _searchable = false
  private _maxVisibleItems = 8
  private _minPopupWidth?: number
  private _maxPopupWidth?: number | 'anchor'
  private _selectedValue: string | null = null
  private _clearable = false
  private _keepOpenOnAnchorPointerDown = false
  private readonly _rowsScroll = new OptionRowScroll(
    () => this._filteredOptions.length,
    () => this._popupLayout(this.popupContext).visibleRows,
    () => this.requestPopupPaint(),
  )
  private get _scrollbarDragging() { return this._rowsScroll.axis.state.dragging }
  private get _scrollbarPointerKey() { return this._rowsScroll.axis.activePointerKey }
  private _onSelect?: (value: string, option: DropdownOption) => boolean | void
  private _onClear?: () => boolean | void
  private _onTab?: (direction: 1 | -1) => void
  private _onClose?: () => void
  private _searchInput = new PopupTextInput(() => PopupManager.instance.requestPaint())
  private _disposables = new DisposableBag()

  constructor(private readonly hostSurface?: { context: () => PopupContext; repaint: () => void }) {
    super()
  }
  protected override get popupContext(): PopupContext { return this.hostSurface?.context() ?? super.popupContext }
  protected override requestPopupPaint(fallback?: () => void): void {
    if (this.hostSurface) this.hostSurface.repaint()
    else if (this.visible && !this._paintedLayout) PopupManager.instance.requestEntrancePaint(this, false, fallback)
    else super.requestPopupPaint(fallback)
  }
  private _openGeneration = 0
  private _emptyText = ''
  private _ownerInput = false
  private _candidateActivated = false

  debugState(): {
    layout: DropdownPopupLayout
    itemHeight: number
    contentY: number
    filteredOptions: DropdownOption[]
    keyboardIndex: number
    scrollOffset: number
    searchText: string
    searchable: boolean
    clearable: boolean
  } {
    const context = this.popupContext
    const layout = this._popupLayout(context)
    const { itemHeight, contentY } = this._listMetrics(context)
    return {
      layout: { ...layout, rect: { ...layout.rect } },
      itemHeight,
      contentY,
      filteredOptions: this._filteredOptions.map(option => ({ ...option })),
      keyboardIndex: this._keyboardIndex,
      scrollOffset: this._rowsScroll.offset,
      searchText: this._searchText,
      searchable: this._searchable,
      clearable: this._canClearSelectedOption(),
    }
  }

  open(opts: {
    options: DropdownOption[]
    /** null opens a suggestion list with keyboard focus but no committed selection. */
    selectedValue: string | null
    anchor: PopupAnchor
    searchable: boolean
    maxVisibleItems: number
    minPopupWidth?: number
    maxPopupWidth?: number | 'anchor'
    clearable?: boolean
    keepOpenOnAnchorPointerDown?: boolean
    ownerInput?: boolean
    emptyText?: string
    onSelect: (value: string, option: DropdownOption) => boolean | void
    onClear?: () => boolean | void
    onTab?: (direction: 1 | -1) => void
    onClose: () => void
  }): void {
    if (this.popupOpen) this.close()
    this._openGeneration += 1
    this._emptyText = opts.emptyText ?? ''
    const previousFocus = FocusManager.instance.current
    this._searchInput.endSession()
    this._options = opts.options
    this._paintedLayout = undefined
    this._filteredOptions = [...opts.options]
    this._selectedValue = opts.selectedValue
    this._anchor = opts.anchor
    this._searchable = opts.searchable
    this._maxVisibleItems = opts.maxVisibleItems
    this._minPopupWidth = opts.minPopupWidth
    this._maxPopupWidth = opts.maxPopupWidth
    this._clearable = opts.clearable ?? false
    this._keepOpenOnAnchorPointerDown = opts.keepOpenOnAnchorPointerDown ?? false
    this._onSelect = opts.onSelect
    this._onClear = opts.onClear
    this._onTab = opts.onTab
    this._onClose = opts.onClose
    this._ownerInput = opts.ownerInput ?? false; this._candidateActivated = false
    this._searchText = ''
    this._hoveredValue = ''
    this._keyboardIndex = opts.selectedValue === null
      ? this._firstEnabledIndex()
      : this._filteredOptions.findIndex(o => o.value === opts.selectedValue)
    this._rowsScroll.offset = 0
    this._scrollToKeyboard()
    this.openPopup({ owner: resolvePopupAnchorTarget(opts.anchor), ...(this._ownerInput ? { interactionMode: 'nonmodal' as const } : {}) })
    if (previousFocus) FocusManager.instance.setFocus(previousFocus)

    if (this._searchable) {
      this._searchInput.beginSession({
        value: '',
        placeholder: '搜索...',
        onInput: (value) => {
          this._searchText = value
          this._filterOptions()
          this.requestPopupPaint()
        },
        onCompositionUpdate: () => {
          this.requestPopupPaint()
        },
        onCompositionEnd: (value) => {
          this._searchText = value
          this._filterOptions()
          this.requestPopupPaint()
        },
        onKeyDown: e => {
          this._handleKeyDown(e)
        },
      })
    }

    this.requestPopupPaint()
  }

  updateOptions(
    options: DropdownOption[],
    selectedValue = this._selectedValue,
    activation: { activate?: boolean } = {},
  ): void {
    this._options = options
    this._selectedValue = selectedValue
    this._filterOptions()
    const selectedIndex = this._filteredOptions.findIndex(option =>
      !option.disabled && option.value === selectedValue,
    )
    this._keyboardIndex = selectedIndex >= 0
      ? selectedIndex
      : this._firstEnabledIndex()
    if (activation.activate) this._candidateActivated = this._keyboardIndex >= 0
    this._hoveredValue = ''
    this._rowsScroll.offset = 0
    this._scrollToKeyboard()
    this.requestPopupPaint()
  }

  private _handleKeyDown(event: KeyboardEvent): boolean {
    if (!this.visible) return false
    if (isImeCompositionKey(event) || this._searchInput.composing) return false
    if (this._ownerInput) {
      if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) return false
      if (event.key === 'Enter' && !this._candidateActivated) return false
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') this._candidateActivated = true
    }
    if (event.key === 'Tab') {
      if (this._onTab && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        event.stopPropagation()
        const onTab = this._onTab
        const direction = event.shiftKey ? -1 : 1
        this.close()
        onTab(direction)
        return true
      }
      this.close()
      return false
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.close()
      return true
    }
    // Keyboard navigation takes ownership from the last stationary mouse hover.
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
      || (!this._searchable && event.key.length === 1 && /\S/.test(event.key))) {
      this._hoveredValue = ''
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      this._moveKeyboard(1)
      return true
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      this._moveKeyboard(-1)
      return true
    }
    if (event.key === 'Home') {
      event.preventDefault()
      this._keyboardIndex = this._firstEnabledIndex()
      this._scrollToKeyboard()
      this.requestPopupPaint()
      return true
    }
    if (event.key === 'End') {
      event.preventDefault()
      this._keyboardIndex = this._lastEnabledIndex()
      this._scrollToKeyboard()
      this.requestPopupPaint()
      return true
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const opt = this._filteredOptions[this._activeIndex()]
      if (opt) this._select(opt)
      return true
    }
    if (!this._searchable && event.key.length === 1 && /\S/.test(event.key)) {
      event.preventDefault()
      this._jumpToPrefix(event.key)
      return true
    }
    return false
  }

  private _filterOptions(): void {
    const q = this._searchText.toLowerCase()
    this._filteredOptions = q
      ? this._options.filter(o => o.label.toLowerCase().includes(q))
      : [...this._options]
    this._keyboardIndex = -1
    this._rowsScroll.offset = 0
  }

  private _firstEnabledIndex(): number {
    return this._filteredOptions.findIndex(option => !option.disabled)
  }

  private _lastEnabledIndex(): number {
    for (let i = this._filteredOptions.length - 1; i >= 0; i--) {
      if (!this._filteredOptions[i]!.disabled) return i
    }
    return -1
  }

  private _moveKeyboard(direction: 1 | -1): void {
    if (this._filteredOptions.length === 0) {
      this._keyboardIndex = -1
      return
    }
    let next = this._keyboardIndex
    for (let step = 0; step < this._filteredOptions.length; step++) {
      next = direction === 1 ? next + 1 : next - 1
      if (next < 0) next = this._filteredOptions.length - 1
      if (next >= this._filteredOptions.length) next = 0
      if (!this._filteredOptions[next]!.disabled) {
        this._keyboardIndex = next
        this._scrollToKeyboard()
        this.requestPopupPaint()
        return
      }
    }
  }

  private _jumpToPrefix(key: string): void {
    const ch = key.toLowerCase()
    const start = Math.max(0, this._keyboardIndex + 1)
    const total = this._filteredOptions.length
    for (let i = 0; i < total; i++) {
      const idx = (start + i) % total
      const option = this._filteredOptions[idx]
      if (option && !option.disabled && option.label.toLowerCase().startsWith(ch)) {
        this._keyboardIndex = idx
        this._scrollToKeyboard()
        this.requestPopupPaint()
        return
      }
    }
  }

  private _scrollToKeyboard(): void {
    if (this._keyboardIndex < 0) return
    this._rowsScroll.reveal(this._keyboardIndex)
  }

  private _resetScrollbarDrag(point?: Offset): void {
    this._rowsScroll.endDrag(point, point ? this._scrollbarMetrics(this.popupContext)?.geometry : undefined)
  }

  private _hideOverflowTooltip(): void {
    TooltipService.currentOrNull?.hide()
  }

  private _optionCheckSize(itemH: number): number {
    return Math.max(10, Math.min(14, Math.round(itemH * 0.45)))
  }

  private _optionTextMaxWidth(rect: { w: number }, hasScrollbar: boolean, context: PopupContext): number {
    const dropdownStyle = deriveDropdownStyle(context.theme)
    const scrollbarStyle = deriveScrollbarStyle(context.theme)
    const scrollbarReserve = hasScrollbar ? scrollbarStyle.gutterSize + 6 : 0
    const checkReserve = this._selectedValue === null ? 0 : this._optionCheckSize(dropdownStyle.itemHeight) + 8
    return Math.max(0, rect.w - dropdownStyle.padding * 4 - checkReserve - scrollbarReserve)
  }

  private _syncOverflowTooltip(
    option: DropdownOption | undefined,
    point: Offset,
    rect: { w: number },
    hasScrollbar: boolean,
    context: PopupContext,
  ): void {
    if (!option?.label) {
      this._hideOverflowTooltip()
      return
    }
    const dropdownStyle = deriveDropdownStyle(context.theme)
    const maxTextW = this._optionTextMaxWidth(rect, hasScrollbar, context)
    const overflow = TextMeasurer.measureWidth(option.label, dropdownStyle.fontSize, dropdownStyle.fontFamily) > maxTextW
    if (overflow) {
      TooltipService.currentOrNull?.show(option.label, point, 250)
      TooltipService.currentOrNull?.updatePos(point)
    } else {
      this._hideOverflowTooltip()
    }
  }

  private _listMetrics(context: PopupContext): {
    rect: { x: number; y: number; w: number; h: number }
    itemHeight: number
    contentY: number
    listHeight: number
  } {
    const dropdownStyle = deriveDropdownStyle(context.theme)
    const popupStyle = derivePopupStyle(context.theme)
    const layout = this._popupLayout(context)
    const rect = layout.rect
    const itemHeight = dropdownStyle.itemHeight
    const searchHeight = this._searchable ? itemHeight + popupStyle.padding : 0
    const contentY = rect.y + popupStyle.padding + searchHeight
    const listHeight = layout.visibleRows * itemHeight
    return { rect, itemHeight, contentY, listHeight }
  }

  private _scrollbarMetrics(context: PopupContext): null | {
    x: number
    y: number
    w: number
    h: number
    thumbY: number
    thumbH: number
    geometry: ScrollbarGeometry
  } {
    const layout = this._popupLayout(context)
    if (this._filteredOptions.length <= layout.visibleRows) return null
    const scrollbarStyle = deriveScrollbarStyle(context.theme)
    const { rect, contentY, listHeight } = this._listMetrics(context)
    const x = rect.x + rect.w - scrollbarStyle.gutterSize - 2
    const geometry = resolveScrollbarGeometry({
      axis: 'vertical',
      trackRect: { x, y: contentY, width: scrollbarStyle.gutterSize, height: listHeight },
      viewportSize: layout.visibleRows,
      contentSize: this._filteredOptions.length,
      scrollOffset: this._rowsScroll.offset,
      visualThickness: scrollbarStyle.thumbThickness,
      minThumbLength: scrollbarStyle.minThumbLength,
      endInset: scrollbarStyle.endInset,
    })
    return {
      x,
      y: contentY,
      w: scrollbarStyle.gutterSize,
      h: listHeight,
      thumbY: geometry.thumbRect.y,
      thumbH: geometry.thumbRect.height,
      geometry,
    }
  }

  private _canClearSelectedOption(): boolean {
    return this._clearable && !!this._selectedValue
  }

  private _activeIndex(): number {
    if (this._hoveredValue) {
      const hoveredIndex = this._filteredOptions.findIndex(opt => opt.value === this._hoveredValue)
      if (hoveredIndex >= 0) return hoveredIndex
    }
    return this._keyboardIndex
  }

  private _select(opt: DropdownOption): void {
    if (opt.disabled) return
    if (this._canClearSelectedOption() && opt.value === this._selectedValue) {
      this._clearSelection()
      return
    }
    this._selectedValue = opt.value
    const generation = this._openGeneration
    let accepted: boolean | void = true
    runCleanupSteps([
      () => { accepted = this._onSelect?.(opt.value, opt) },
      () => {
        if (!this.visible || generation !== this._openGeneration) return
        if (accepted === false) PopupManager.instance.requestPaint()
        else this.close()
      },
    ])
  }

  private _clearSelection(): void {
    if (!this._canClearSelectedOption()) return
    this._selectedValue = ''
    let accepted: boolean | void = true
    runCleanupSteps([
      () => { accepted = this._onClear?.() },
      () => {
        if (accepted === false) PopupManager.instance.requestPaint()
        else this.close()
      },
    ])
  }

  /** @internal Geometry changes require the normal full repaint and cursor update. */
  entrancePaintBounds(context: PopupContext) {
    const layout = this._popupLayout(context)
    if (this._paintedLayout && layout !== this._paintedLayout) return undefined
    const { x, y, w, h } = layout.rect
    const style = derivePopupStyle(context.theme)
    // Match DrawList's exterior shadow clip, plus a pixel for snapping.
    const pad = Math.ceil(2 * style.shadowBlur + Math.max(Math.abs(style.shadowOffsetX), Math.abs(style.shadowOffsetY))) + 2
    return { x: x - pad, y: y - pad, width: w + 2 * pad, height: h + 2 * pad }
  }

  private _popupLayout(context: PopupContext): DropdownPopupLayout {
    const dropdownStyle = deriveDropdownStyle(context.theme)
    const popupStyle = derivePopupStyle(context.theme)
    const anchorRect = resolvePopupAnchorRect(this._anchor)
    const itemH = dropdownStyle.itemHeight
    const searchH = this._searchable ? itemH + popupStyle.padding : 0
    const { fontSize, fontFamily } = dropdownStyle
    const options = this._filteredOptions
    const revision = TextMeasurer.revision
    const viewport = popupViewportRect(context)
    const mode = deriveComponentPolicy(context.theme).popupWidth
    const keys = [options, revision, context.theme, mode, fontSize, fontFamily, itemH, searchH,
      viewport.x, viewport.y, viewport.width, viewport.height, context.viewport.dpr,
      anchorRect.x, anchorRect.y, anchorRect.w, anchorRect.h, this._selectedValue === null,
      this._maxVisibleItems, this._minPopupWidth, this._maxPopupWidth, this._emptyText]
    const cached = this._layoutCache
    if (cached && keys.every((value, i) => value === cached.keys[i])) return cached.layout

    let textW = 0
    if (mode !== 'anchor') {
      const widths = this._widthCache
      // Open, filtering and updateOptions replace the array. Compare labels only
      // at that boundary so reopening large lists doesn't churn the font cache.
      if (widths && widths.revision === revision && widths.fontSize === fontSize &&
          widths.fontFamily === fontFamily && (widths.options === options ||
            (widths.labels.length === options.length && options.every((o, i) => o.label === widths.labels[i])))) {
        widths.options = options
        textW = widths.width
      } else {
        const labels: string[] = []
        for (const option of options) {
          labels.push(option.label)
          textW = Math.max(textW, TextMeasurer.measureWidth(option.label, fontSize, fontFamily))
        }
        this._widthCache = { options, labels, revision, fontSize, fontFamily, width: textW }
      }
    }
    const scrollbarReserve = this._filteredOptions.length > this._maxVisibleItems
      ? deriveScrollbarStyle(context.theme).gutterSize + 6
      : 0
    const checkReserve = this._selectedValue === null ? 0 : this._optionCheckSize(itemH) + 8
    const layout = resolveDropdownPopupLayout({
      context,
      anchorRect,
      desiredWidth: textW + dropdownStyle.padding * 4 + checkReserve + scrollbarReserve,
      rowCount: this._filteredOptions.length,
      maxVisibleRows: this._maxVisibleItems,
      rowHeight: itemH,
      extraHeight: searchH + popupStyle.padding * 2 + (this._filteredOptions.length === 0 && this._emptyText ? itemH : 0),
      minPopupWidth: this._minPopupWidth,
      maxPopupWidth: this._maxPopupWidth === 'anchor' ? anchorRect.w : this._maxPopupWidth,
    })
    this._layoutCache = { keys, layout }
    return layout
  }

  // 弹出层矩形（全局坐标）
  private _popupRect(context: PopupContext): { x: number; y: number; w: number; h: number } {
    return this._popupLayout(context).rect
  }

  private _anchorRect(): { x: number; y: number; w: number; h: number } {
    const anchorRect = resolvePopupAnchorRect(this._anchor)
    return { x: anchorRect.x, y: anchorRect.y, w: anchorRect.w, h: anchorRect.h }
  }

  private _hitAnchor(point: Offset): boolean {
    const rect = this._anchorRect()
    return point.x >= rect.x && point.x <= rect.x + rect.w &&
      point.y >= rect.y && point.y <= rect.y + rect.h
  }

  // ---- Interceptor 接口（供 EventDispatcher 使用）----

  hitTest(point: Offset, context: PopupContext): boolean {
    if (!this.visible) return false
    const r = this._popupRect(context)
    return point.x >= r.x && point.x <= r.x + r.w &&
           point.y >= r.y && point.y <= r.y + r.h
  }

  onPointerDown(event: PopupPointerEvent, context: PopupContext): void {
    if (!isPrimaryPointerButton(event)) return
    if (!this.visible) return
    if (
      this._scrollbarDragging &&
      this._scrollbarPointerKey !== pointerKey(event)
    ) {
      return
    }
    const point = event.position
    if (!this.hitTest(point, context)) { this.close(); return }

    const dropdownStyle = deriveDropdownStyle(context.theme)
    const popupStyle = derivePopupStyle(context.theme)
    const itemH = dropdownStyle.itemHeight
    const r = this._popupRect(context)
    const searchH = this._searchable ? itemH + popupStyle.padding : 0
    const searchX = r.x + popupStyle.padding
    const searchW = r.w - popupStyle.padding * 2
    const searchY = r.y + popupStyle.padding
    const listY = r.y + popupStyle.padding + searchH
    const scrollbar = this._scrollbarMetrics(context)

    if (this._searchable && this._searchInput.hitTest(point, { x: searchX, y: searchY, w: searchW, h: itemH })) {
      this._searchInput.handlePointerDown(point, { x: searchX, y: searchY, w: searchW, h: itemH }, event.clickCount)
      return
    }

    if (
      scrollbar &&
      point.x >= scrollbar.x &&
      point.x <= scrollbar.x + scrollbar.w &&
      point.y >= scrollbar.y &&
      point.y <= scrollbar.y + scrollbar.h
    ) {
      const result = this._rowsScroll.axis.beginPointer(point, scrollbar.geometry, pointerKey(event))
      if (result.scrollOffset !== undefined) this._rowsScroll.set(Math.round(result.scrollOffset))
      this.requestPopupPaint()
      return
    }

    if (point.y >= listY) {
      const i = Math.floor((point.y - listY) / itemH) + this._rowsScroll.offset
      const opt = this._filteredOptions[i]
      if (opt) this._select(opt)
    }
  }

  onPointerMove(event: PopupPointerEvent, context: PopupContext): void {
    if (!this.visible) return
    if (
      this._scrollbarDragging &&
      this._scrollbarPointerKey !== pointerKey(event)
    ) {
      return
    }
    this._searchInput.handlePointerMove(event.position)
    const point = event.position
    if (this._scrollbarDragging && pointerKey(event) === this._scrollbarPointerKey) {
      const metrics = this._scrollbarMetrics(context)
      if (!metrics) return
      const result = this._rowsScroll.axis.updatePointer(point, metrics.geometry, pointerKey(event))
      this._rowsScroll.set(Math.round(result.scrollOffset ?? this._rowsScroll.offset))
      return
    }
    const scrollbar = this._scrollbarMetrics(context)
    const scrollbarChanged = scrollbar
      ? this._rowsScroll.axis.updateHover(point, scrollbar.geometry)
      : this._rowsScroll.axis.clearHover()
    if (scrollbarChanged) this.requestPopupPaint()
    const dropdownStyle = deriveDropdownStyle(context.theme)
    const popupStyle = derivePopupStyle(context.theme)
    const itemH = dropdownStyle.itemHeight
    const layout = this._popupLayout(context)
    const r = layout.rect
    const searchH = this._searchable ? itemH + popupStyle.padding : 0
    const listY = r.y + popupStyle.padding + searchH
    const listH = layout.visibleRows * itemH
    const inList =
      point.x >= r.x &&
      point.x <= r.x + r.w &&
      point.y >= listY &&
      point.y <= listY + listH

    if (!inList) {
      if (this._hoveredValue) {
        this._hoveredValue = ''
        this._hideOverflowTooltip()
        PopupManager.instance.requestPaint()
      }
      return
    }

    const i = Math.floor((point.y - listY) / itemH) + this._rowsScroll.offset
    const opt = this._filteredOptions[i]
    const key = opt?.value ?? ''
    const hasScrollbar = this._filteredOptions.length > layout.visibleRows
    if (key !== this._hoveredValue) {
      this._hoveredValue = key
      this._syncOverflowTooltip(opt, point, r, hasScrollbar, context)
      PopupManager.instance.requestPaint()
    } else {
      this._syncOverflowTooltip(opt, point, r, hasScrollbar, context)
    }
  }

  onPointerUp(event: PopupPointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (
      this._scrollbarDragging &&
      this._scrollbarPointerKey !== pointerKey(event)
    ) {
      return
    }
    this._searchInput.handlePointerUp()
    this._resetScrollbarDrag(event.position)
  }

  onPointerCancel(event: PopupPointerEvent): void {
    if (
      this._scrollbarDragging &&
      this._scrollbarPointerKey !== pointerKey(event)
    ) {
      return
    }
    this._searchInput.handlePointerCancel()
    this._resetScrollbarDrag()
  }

  onWheel(event: WheelPointerEvent, context: PopupContext): boolean {
    if (!this.visible || !this.hitTest(event.position, context)) return false
    const maxScroll = this._rowsScroll.max()
    if (maxScroll <= 0 || event.deltaY === 0) return false
    this._rowsScroll.wheel(event, deriveDropdownStyle(context.theme).itemHeight)
    return true
  }

  onKeyDown(event: KeyboardEvent): boolean {
    return this._handleKeyDown(event)
  }

  onOutsidePointerDown(event: PopupPointerEvent): boolean {
    if (!this._hitAnchor(event.position)) return false
    if (this._keepOpenOnAnchorPointerDown) return false
    this.close()
    return true
  }

  // ---- 绘制（由外部在 overlay 层调用）----

  paint(context: PaintContext): void {
    if (!this.visible) return
    const popupContext = this.popupContext
    const dropdown = deriveDropdownStyle(context.theme)
    const scrollbarStyle = deriveScrollbarStyle(context.theme)
    const popupStyle = derivePopupStyle(context.theme)
    const dl = new DrawList(context)
    const layout = this._popupLayout(popupContext)
    this._paintedLayout = layout
    const r = layout.rect
    const itemH = dropdown.itemHeight

    drawPopupPanel(dl, r.x, r.y, r.w, r.h, popupStyle)

    let contentY = r.y + popupStyle.padding

    // 搜索框
    if (this._searchable) {
      const searchX = r.x + popupStyle.padding
      const searchW = r.w - popupStyle.padding * 2
      this._searchInput.paint(context, {
        x: searchX,
        y: contentY,
        w: searchW,
        h: itemH,
      }, context.theme)

      contentY += itemH + popupStyle.padding
    }

    // 选项列表
    const visibleCount = Math.min(this._filteredOptions.length - this._rowsScroll.offset, layout.visibleRows)
    const listH = visibleCount * itemH
    const hasScrollbar = this._filteredOptions.length > layout.visibleRows
    const optionTextMaxW = this._optionTextMaxWidth(r, hasScrollbar, popupContext)
    const insetX = dropdown.itemInsetX
    const scrollbarReserve = hasScrollbar ? scrollbarStyle.gutterSize + 4 : 0
    const itemX = r.x + insetX
    const itemW = Math.max(0, r.w - insetX * 2 - scrollbarReserve)
    const checkSize = this._optionCheckSize(itemH)
    dl.pushClip(r.x + 1, contentY, Math.max(0, r.w - 2), listH)
    for (let vi = 0; vi < visibleCount; vi++) {
      const i = vi + this._rowsScroll.offset
      const opt = this._filteredOptions[i]
      if (!opt) break
      const optY = contentY + vi * itemH
      const isSelected = opt.value === this._selectedValue
      const isHovered = opt.value === this._hoveredValue
      const isKbSelected = !this._hoveredValue && i === this._keyboardIndex
      const itemState = {
        disabled: !!opt.disabled,
        selected: isSelected,
        hovered: isHovered || isKbSelected,
      }

      const itemY = optY + 1
      const itemDrawH = Math.max(0, itemH - 2)
      const itemBg = resolveBgColor(dropdown.itemBg, itemState)
      if (itemBg.a > 0 && itemW > 0 && itemDrawH > 0) {
        dl.fillRect(itemX, itemY, itemW, itemDrawH, itemBg, dropdown.itemRadius)
      }

      if (isKbSelected && !opt.disabled && itemW > 2 && itemDrawH > 2) {
        paintFocusOutline(dl, context.theme, itemX, itemY, itemW, itemDrawH, context.theme.focusBorder, dropdown.itemRadius)
      }
      const textColor = resolveTextColor(dropdown.itemText, itemState)
      const fontWeight = isSelected && !opt.disabled ? 500 : undefined
      const displayLabel = ellipsizeText(
        opt.label,
        optionTextMaxW,
        text => TextMeasurer.measureWidth(text, dropdown.fontSize, dropdown.fontFamily, fontWeight),
      )
      dl.fillText(
        displayLabel,
        r.x + dropdown.padding * 2,
        optY + itemH / 2,
        textColor,
        dropdown.fontSize,
        dropdown.fontFamily,
        'left',
        'middle',
        fontWeight,
      )
      if (isSelected && itemW >= checkSize + 12) {
        const checkX = itemX + itemW - dropdown.padding - checkSize
        const checkY = optY + (itemH - checkSize) / 2
        const checkColor = opt.disabled
          ? resolveTextColor(dropdown.itemText, 'disabled')
          : dropdown.checkColor
        dl.drawCheckmark(checkX, checkY, checkSize, checkColor, 1.75)
      }
    }
    dl.popClip()
    if (this._filteredOptions.length === 0 && this._emptyText) {
      paintSingleLineText(dl, {
        text: this._emptyText,
        x: r.x + dropdown.padding * 2,
        y: contentY + itemH / 2,
        maxWidth: Math.max(0, r.w - dropdown.padding * 4),
        color: resolveTextColor(dropdown.itemText, 'disabled'),
        fontSize: dropdown.fontSize,
        fontFamily: dropdown.fontFamily,
      })
    }

    // 滚动条（超出 maxVisibleItems 时显示）
    if (hasScrollbar) {
      const sbH = layout.visibleRows * itemH
      paintVBar({
        dl,
        style: scrollbarStyle,
        trackX: r.x + r.w - scrollbarStyle.gutterSize - 2,
        trackY: contentY,
        trackW: scrollbarStyle.gutterSize,
        trackH: sbH,
        viewSize: layout.visibleRows,
        contentSize: this._filteredOptions.length,
        scrollOffset: this._rowsScroll.offset,
        state: this._rowsScroll.axis.state,
      })
    }
  }

  dispose(): void {
    this.close()
    this._searchInput.dispose()
    this._disposables.dispose()
    this._onSelect = undefined
    this._onClear = undefined
    this._onTab = undefined
    this._onClose = undefined
  }

  protected override onPopupClose(): void {
    this._resetScrollbarDrag()
    this._searchInput.endSession()
    this._hideOverflowTooltip()
    this._onClose?.()
  }
}

// ---- RenderComboBox: 单选字段；可搜索时在字段内编辑查询 ----

export type ComboBoxValueChangeReason = 'selection' | 'clear'

export class RenderComboBox extends RenderBox implements
  InteractiveRenderObject,
  Focusable,
  GestureArenaMember,
  ValueEditor<string, ComboBoxValueChangeReason, DropdownOption | null> {
  override get paintBounds() { return triggerPaintBounds(super.paintBounds, this.currentTheme) }
  static override debugTypeName = 'RenderComboBox'
  private _options: DropdownOption[]
  private _value: string
  placeholder: string
  onChange?: (value: string, option: DropdownOption | null) => void
  private _searchable: boolean
  maxVisibleItems: number
  private _disabled: boolean
  private _readonly: boolean
  private _status: FormFieldStatus
  private _prefixText: string
  private _suffixText: string
  private _clearable: boolean
  private readonly _focusRegistration = new FocusRegistration(this, () => !this.disabled && !this.readonly)

  private get _hovered() { return this._searchSession.hovered }
  private _popup: DropdownPopup
  private _disposed = false
  private _queryText: string | null = null
  private _textActivationKey = Symbol('combo-text')
  readonly preventsPointerActivationOnAccept = true
  onDoubleClick?: (position: Offset) => void
  private readonly _textInput = new TextInputController({ source: this, onInvalidate: () => this.markNeedsPaint() })
  private readonly _singleLineInput = new SingleLineTextInput({
    controller: this._textInput,
    getFont: () => deriveDropdownStyle(this.themeForLayoutMetrics()),
    getDisplayText: () => this._displayText(),
    measureText: text => this._measureText(text),
    getViewportWidth: () => this._triggerLayout().valueRect.w,
    getTextOrigin: () => ({ x: this._triggerLayout().valueRect.x, y: this.globalOffset.y + 4 }),
  })
  private readonly _searchSession = new SearchFieldSession({
    input: this._textInput,
    line: this._singleLineInput,
    hit: point => pointInField(this, point),
    enabled: () => !this.disabled && !this.readonly,
    disposed: () => this._disposed,
    searchable: () => this.searchable,
    popupVisible: () => this._popup.visible,
    invalidateActivation: () => this._invalidateTextActivation(),
    transferFocusToPopup: true,
    reset: () => this._resetQueryPresentation(),
    display: () => this._displayText(),
    selected: () => this._selectedLabel(),
    apply: value => this._applyQuery(value),
    keyDown: event => this.onKeyDown(event),
    invalidate: () => this.markNeedsPaint(),
    ignoreProcessKey: false,
    close: () => this._popup.close(),
    blur: () => this._valueEditorEvents.emitBlur(),
  })
  private readonly _valueEditorEvents = new ValueEditorEventEmitter<
    string,
    ComboBoxValueChangeReason,
    DropdownOption | null
  >()

  constructor(opts: RenderBoxOptions & {
    options: DropdownOption[]
    value?: string
    placeholder?: string
    onChange?: (value: string, option: DropdownOption | null) => void
    searchable?: boolean
    maxVisibleItems?: number
    disabled?: boolean
    readonly?: boolean
    status?: FormFieldStatus
    prefixText?: string
    suffixText?: string
    clearable?: boolean
  }) {
    super(opts)
    this._options = opts.options
    this._value = opts.value ?? ''
    this.placeholder = opts.placeholder ?? '请选择...'
    this.onChange = opts.onChange
    this._searchable = opts.searchable ?? false
    if (this._searchable) this.onDoubleClick = position => this._selectWord(position)
    this.maxVisibleItems = opts.maxVisibleItems ?? 8
    this._disabled = opts.disabled ?? false
    this._readonly = opts.readonly ?? false
    this._status = opts.status ?? 'default'
    this._prefixText = opts.prefixText ?? ''
    this._suffixText = opts.suffixText ?? ''
    this._clearable = opts.clearable ?? false
    this._popup = new DropdownPopup()
    this._focusRegistration.refresh()
  }

  get searchable(): boolean { return this._searchable }
  set searchable(searchable: boolean) {
    if (this._searchable === searchable) return
    this._searchable = searchable
    this._invalidateTextActivation()
    this.onDoubleClick = searchable ? position => this._selectWord(position) : undefined
    this._popup.close()
    this._searchSession.edit.end()
    this._resetQueryPresentation()
    this._searchSession.start()
    this.markNeedsPaint()
  }

  get options(): DropdownOption[] { return this._options }
  set options(options: DropdownOption[]) {
    if (this._options === options) return
    this._options = options
    if (this._popup.visible) this._popup.close()
    if (this._queryText !== null || this._textInput.composing) this._resetQueryPresentation()
    else this._searchSession.syncCommittedInput(this._queryText !== null)
    this.markNeedsPaint()
  }

  get value(): string { return this._value }
  set value(value: string) {
    if (this._value === value) return
    this._value = value
    this._searchSession.syncCommittedInput(this._queryText !== null)
    this.markNeedsPaint()
  }

  getValue(): string {
    return this.value
  }

  setValue(value: string): void {
    if (this.value === value) return
    this._popup.close()
    this._resetQueryPresentation()
    this.value = value
  }

  subscribeValueChange(
    listener: ValueEditorValueChangeListener<
      string,
      ComboBoxValueChangeReason,
      DropdownOption | null
    >,
  ): DisposeFn {
    return this._valueEditorEvents.subscribeValueChange(listener)
  }

  subscribeBlur(listener: () => void): DisposeFn {
    return this._valueEditorEvents.subscribeBlur(listener)
  }

  get disabled(): boolean { return this._disabled }
  set disabled(disabled: boolean) {
    if (this._disabled === disabled) return
    this._disabled = disabled
    if (disabled) {
      runCleanupSteps([
        () => { this._searchSession.hovered = false },
        () => this._searchSession.end(),
        () => this._focusRegistration.refresh(),
        () => this.markNeedsPaint(),
      ])
      return
    }
    this._focusRegistration.refresh()
    this.markNeedsPaint()
  }

  get readonly(): boolean { return this._readonly }
  set readonly(readonly: boolean) {
    if (this._readonly === readonly) return
    this._readonly = readonly
    if (readonly) {
      runCleanupSteps([
        () => { this._searchSession.hovered = false },
        () => this._searchSession.end(),
        () => this._focusRegistration.refresh(),
        () => this.markNeedsPaint(),
      ])
      return
    }
    this._focusRegistration.refresh()
    this.markNeedsPaint()
  }

  get status(): FormFieldStatus { return this._status }
  set status(status: FormFieldStatus) {
    if (this._status === status) return
    this._status = status
    this.markNeedsPaint()
  }

  get prefixText(): string { return this._prefixText }
  set prefixText(prefixText: string) {
    if (this._prefixText === prefixText) return
    this._prefixText = prefixText
    this.markNeedsPaint()
  }

  get suffixText(): string { return this._suffixText }
  set suffixText(suffixText: string) {
    if (this._suffixText === suffixText) return
    this._suffixText = suffixText
    this.markNeedsPaint()
  }

  get clearable(): boolean { return this._clearable }
  set clearable(clearable: boolean) {
    if (this._clearable === clearable) return
    this._clearable = clearable
    this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  get isFocused(): boolean {
    return this._searchSession.focused || this._popup.visible
  }

  focusIn(): void { this._searchSession.focusIn() }

  focusOut(): void { this._searchSession.focusOut() }

  requestFocus(): void {
    if (this.disabled || this.readonly || !FocusManager.available) return
    FocusManager.instance.setFocus(this)
  }

  blur(): void {
    this._invalidateTextActivation()
    this._popup.close()
    this._resetQueryPresentation()
    if (!FocusManager.available) {
      this.focusOut()
      return
    }
    FocusManager.instance.clearFocusOf(this)
  }

  [GET_POPUP_ANCHOR_RECT](): { x: number; y: number; width: number; height: number } {
    const g = this.globalOffset
    return { x: g.x, y: g.y, width: this.size.width, height: this.size.height }
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const inputStyle = deriveTextInputStyle(context.theme)
    this.size = constrainSize(constraints, {
      width: constraints.maxWidth === Infinity ? 200 : constraints.maxWidth,
      height: inputStyle.height,
    })
    if (context.pass !== 'measure') this._searchSession.edit.refreshLayout(!!this.parent)
  }

  performPaint(context: PaintContext, offset: Offset): void {
    context = formFieldPaintContext(context, this.themeForLayoutMetrics(context.theme))
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w } = this.size
    const input = deriveTextInputStyle(context.theme)
    const dropdown = deriveDropdownStyle(context.theme)
    const readonlyVisual = this.readonly && !this.disabled
    const shell = paintTriggerFieldShell(context, offset, w, {
      editable: this.searchable,
      // A non-editable trigger keeps its normal surface during transient read-only locks.
      readonly: readonlyVisual && this.searchable,
      height: this.size.height,
      focused: readonlyVisual ? false : this._popup.visible || this._searchSession.focused,
      hovered: readonlyVisual ? false : this._hovered,
      disabled: this.disabled,
      status: this.status,
      prefixText: this.prefixText,
      suffixText: this.suffixText,
      showClearButton: this._showClearButton(),
      reserveTrailingWidth: dropdown.fontSize,
    })
    const fieldHeight = shell.fieldHeight

    const selectedOpt = this.options.find(o => o.value === this.value)
    const text = this._displayText()
    const showingPlaceholder = this._queryText !== null ? text.length === 0 : !selectedOpt
    const displayText = showingPlaceholder ? this.placeholder : text
    const textColor = this.disabled
      ? input.textDisabled
      : showingPlaceholder ? input.placeholderText : resolveTextColor(dropdown.itemText, 'normal')
    const fullTooltipText = selectedOpt?.label ?? ''
    if (this._queryText !== null || !selectedOpt || !fullTooltipText) {
      this.tooltip = undefined
    } else {
      const measuredWidth = TextMeasurer.measureWidth(fullTooltipText, dropdown.fontSize, dropdown.fontFamily)
      this.tooltip = measuredWidth > shell.valueRect.w ? fullTooltipText : undefined
    }
    dl.pushClip(shell.valueRect.x, y, shell.valueRect.w, fieldHeight)
    if (this.searchable && this._searchSession.focused && this._textInput.hasSession) {
      paintSingleLineEditableText({
        dl,
        controller: this._textInput,
        displayText: text,
        measureText: value => this._measureText(value),
        fontSize: dropdown.fontSize,
        fontFamily: dropdown.fontFamily,
        textX: shell.valueRect.x - this._textInput.scrollX,
        textY: y + fieldHeight / 2,
        lineTop: y + 4,
        lineBottom: y + fieldHeight - 4,
        textColor,
        selectionBg: input.selectionBg,
        caretColor: input.caretColor,
        compositionTextColor: input.compositionText,
        compositionUnderlineColor: input.focusedBorder,
        placeholder: showingPlaceholder ? this.placeholder : undefined,
        placeholderColor: input.placeholderText,
      })
    } else paintSingleLineText(dl, {
      text: displayText,
      x: shell.valueRect.x,
      y: y + fieldHeight / 2,
      maxWidth: shell.valueRect.w,
      color: textColor,
      fontSize: dropdown.fontSize,
      fontFamily: dropdown.fontFamily,
    })
    dl.popClip()

    // 下拉箭头
    const arrowX = (shell.trailingRect?.x ?? (x + w - input.padding - dropdown.fontSize)) + dropdown.fontSize / 2
    const arrowY = y + fieldHeight / 2
    const arrowColor = this.disabled
      ? input.textDisabled
      : readonlyVisual
        ? input.placeholderText
        : resolveTextColor(dropdown.arrowText, this._popup.visible || this._searchSession.focused ? 'selected' : 'normal')
    const iconSize = Math.max(12, Math.min(14, dropdown.fontSize))
    paintIconGlyph(context, {
      name: readonlyVisual ? 'lock' : this._popup.visible ? 'chevron-up' : 'chevron-down',
      x: arrowX - iconSize / 2,
      y: arrowY - iconSize / 2,
      size: iconSize,
      color: arrowColor,
    })
  }

  private _openPopup(): void {
    if (this.disabled || this.readonly || this._disposed || this._popup.visible) return
    const fieldInput = this.searchable
    this._popup.open({
      options: fieldInput ? this._queryOptions() : this.options,
      selectedValue: this.value,
      anchor: this as PopupAnchorTarget,
      searchable: false,
      ownerInput: fieldInput,
      // Closing a popup scope invalidates the original Tab dispatch. A searchable
      // field keeps its own nonmodal input session and uses normal focus traversal.
      onTab: fieldInput ? undefined : direction => FocusManager.instance.moveFocusFrom(this, direction),
      emptyText: fieldInput ? '无匹配项' : undefined,
      maxVisibleItems: this.maxVisibleItems,
      onSelect: (value, option) => {
        this.value = value
        if (fieldInput) {
          this._popup.close()
          this._resetQueryPresentation()
          this._emitValueChange(value, option, 'selection')
          return false
        }
        this._emitValueChange(value, option, 'selection')
      },
      onClose: () => {
        if (fieldInput) this._resetQueryPresentation()
        this.markNeedsPaint()
      },
    })
    if (fieldInput && this._popup.visible) {
      PopupManager.instance.updateInteractionMode(this._popup, 'nonmodal', { closeOnTransient: true })
      this._updateQueryOptions()
    }
    this.markNeedsPaint()
  }

  onPointerDown(e: PointerEvent): void {
    if (this._searchSession.ignores(e)) return
    if (!isPrimaryPointerButton(e)) return
    if (this.disabled || this.readonly || this._disposed || !pointInField(this, e.position)) return
    const layout = this._triggerLayout()
    if (pointInFormFieldRect(layout.clearRect, e.position)) {
      this._clearValue()
      return
    }
    if (!this.searchable) {
      if (this._popup.visible) this._popup.close()
      else {
        FocusManager.instance.setFocus(this)
        this._openPopup()
      }
      return
    }
    const wasFocused = this._searchSession.focused
    FocusManager.instance.setFocus(this)
    if (!this._searchSession.focused || this._disposed || this.disabled || this.readonly) return
    this._searchSession.start()
    this._searchSession.edit.focusComposer()
    if (pointInFormFieldRect(layout.trailingRect, e.position)) {
      if (this._popup.visible) this._popup.close()
      else this._openPopup()
      return
    }
    if (!this._popup.visible) this._openPopup()
    if (!this._searchSession.focused || this._disposed || this.disabled || this.readonly) return
    this._searchSession.begin(e, this, wasFocused)
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || this.disabled || this._disposed || this._searchSession.composing(event)) return false
    if (this.readonly) return false
    if (this.searchable) {
      if (event.key === 'Tab') {
        this._popup.close()
        this._resetQueryPresentation()
        return false
      }
      if (this._popup.visible) {
        const handled = PopupManager.instance.withContextFor(this._popup, () => this._popup.onKeyDown(event))
        if (!handled && event.key === 'Enter') {
          event.preventDefault()
          return true
        }
        return handled
      }
      if (event.key === 'Enter' || event.key === 'ArrowDown') {
        event.preventDefault()
        this._openPopup()
        return true
      }
      return false
    }
    if (event.key === 'Escape' && this._popup.visible) {
      event.preventDefault()
      this._popup.close()
      this.markNeedsPaint()
      return true
    }
    if (this._popup.visible) return false
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault()
      this._openPopup()
      return true
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && this._showClearButton()) {
      event.preventDefault()
      this._clearValue()
      return true
    }
    return false
  }

  private _showClearButton(): boolean {
    return this.clearable && !this.disabled && !this.readonly && this.value.length > 0
  }

  private _triggerLayout() {
    return layoutDropdownTrigger(this.themeForLayoutMetrics(), this.globalOffset, this.size,
      this.prefixText, this.suffixText, this._showClearButton())
  }

  private _clearValue(): void {
    if (!this._showClearButton()) return
    this._popup.close()
    FocusManager.instance.setFocus(this)
    this.value = ''
    this._emitValueChange('', null, 'clear')
    this.markNeedsPaint()
  }

  private _emitValueChange(
    value: string,
    option: DropdownOption | null,
    reason: ComboBoxValueChangeReason,
  ): void {
    runCleanupSteps([
      () => this.onChange?.(value, option),
      () => this._valueEditorEvents.emitValueChange({
        value,
        reason,
        detail: option,
      }),
    ])
  }

  onPointerMove(e: PointerEvent): void {
    this._searchSession.move(e)
  }

  acceptGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._searchSession.accept(pointerId, pointerType)
  }

  rejectGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._searchSession.reject(pointerId, pointerType)
  }

  onPointerUp(e: PointerEvent): void {
    this._searchSession.release(e)
  }

  onPointerCancel(e: PointerEvent): void {
    this._searchSession.cancel(e)
  }

  onPointerLeave(_e: PointerEvent): void {
    this._searchSession.leave()
  }

  override detach(): void {
    runCleanupSteps([() => this.blur(), () => super.detach()])
  }

  protected override onVisibilityChanged(visible: boolean): void {
    if (!visible) this.blur()
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._queryText = null
    this._invalidateTextActivation()
    runCleanupSteps([
      () => this._searchSession.resetSelection(),
      () => this._textInput.dispose(),
      () => this._valueEditorEvents.dispose(),
      () => this._popup.dispose(),
      () => {
        this._focusRegistration.release()
        this._searchSession.focused = false
        this._searchSession.hovered = false
      },
      () => super.dispose(),
    ])
  }

  private _selectedLabel(): string {
    return this.options.find(option => option.value === this.value)?.label ?? ''
  }

  private _displayText(): string {
    if (this._textInput.composing) return this._textInput.composerValue
    return this._queryText ?? this._selectedLabel()
  }

  private _measureText(text: string): number {
    const style = deriveDropdownStyle(this.themeForLayoutMetrics())
    return TextMeasurer.measureWidth(text, style.fontSize, style.fontFamily)
  }

  shouldIgnoreKeyDown(event: KeyboardEvent): boolean {
    return this.searchable && this._searchSession.composing(event)
  }

  private _applyQuery(value: string): void {
    if (!this.searchable || !this._searchSession.focused || this.disabled || this.readonly || this._disposed) return
    this._queryText = value
    if (this._popup.visible) this._updateQueryOptions()
    else this._openPopup()
    this.markNeedsPaint()
  }

  private _queryOptions(): DropdownOption[] {
    const query = (this._queryText ?? '').toLowerCase()
    return query ? this.options.filter(option => option.label.toLowerCase().includes(query)) : this.options
  }

  private _updateQueryOptions(): void {
    this._popup.updateOptions(this._queryOptions(), this.value, { activate: true })
  }

  private _resetQueryPresentation(): void {
    this._queryText = null
    this._searchSession.resetPresentation()
  }

  private _selectWord(position: Offset): void {
    if (!this.searchable || this.disabled || this.readonly || this._disposed || !pointInField(this, position)) return
    if (!pointInFormFieldRect(this._triggerLayout().valueRect, position)) return
    this.requestFocus()
    this._searchSession.resetSelection()
    this._singleLineInput.selectWordFromGlobal(position.x, { text: this._displayText(), syncComposer: true })
    this._searchSession.edit.refresh({ resetBlink: true })
  }

  private _invalidateTextActivation(): void {
    this._textActivationKey = Symbol('combo-text')
  }

  override hitTestPath(point: Offset, result: HitTestResult): boolean {
    if (!this.searchable) return super.hitTestPath(point, result)
    const path = new HitTestResult()
    if (!super.hitTestPath(point, path)) return false
    const layout = this._triggerLayout()
    const text = pointInField(this, point) && pointInFormFieldRect(layout.valueRect, point) &&
      !pointInFormFieldRect(layout.clearRect, point) && !pointInFormFieldRect(layout.trailingRect, point)
    for (const entry of path.path) result.add(entry.target === this ? { ...entry, key: text ? this._textActivationKey : 'combo-field' } : entry)
    return true
  }

}
