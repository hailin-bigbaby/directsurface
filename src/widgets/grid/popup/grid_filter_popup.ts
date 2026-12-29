import { paintSingleLineText } from '../../../rendering/text_painter'
import { paintFocusOutline } from '../../../rendering/focus_ring'
import { focusStrokeWidth } from '../../../theme/focus_style'
import { scrollPixels, VerticalScrollTarget, WheelRows } from '../../../gestures/wheel_scroll'
import { deriveComponentPolicy } from '../../../theme/component_policy'
import { surfaceFinish } from '../../../rendering/surface_material'
import { isImeCompositionKey } from '../../../core/keyboard_event'
import { pointInRect } from '../../../core/geometry'
import type { PaintContext } from '../../../rendering/paint_context'
import { isPrimaryPointerButton, type PointerEvent, type WheelPointerEvent } from '../../../gestures/hit_test'
import { PopupManager, type Popup, type PopupContext } from '../../../core/popup_manager'
import { PopupPanelShell, type PopupPanelLayout } from '../../../core/popup_shell'
import { PopupTextInput } from '../../popup_text_input'
import { resolveHairlineWidth } from '../../../rendering/pixel_geometry'
import { pushSurfaceInnerClip, paintCheckboxBox } from '../../surface_appearance'
import { DrawList } from '../../../rendering/draw_list'
import { drawPopupPanel, paintPickerFooterButtons } from '../../../rendering/popup_painter'
import {
  deriveCheckboxStyle,
  deriveDropdownStyle,
  deriveGridFilterPopupStyle,
  derivePopupStyle,
  deriveSemanticTextStyle,
  deriveScrollbarStyle,
  deriveTextInputStyle,
  resolveBgColor,
  resolveTextColor,
  type GridFilterPopupStyleTokens,
} from '../../../theme/component_styles'
import {
  paintVBar,
  resolveScrollbarGeometry,
  type ScrollbarGeometry,
} from '../../../rendering/scrollbar'
import { ScrollbarAxisController } from '../../../gestures/scrollbar_interaction_controller'
import { pointerKey } from '../../../gestures/pointer_identity'
import type {
  GridColumnDef,
  GridFilterOperator,
  GridFilterRule,
  GridFilterValue,
} from '../grid_types'
import { sameGridFilterValue } from '../grid_filter_values'
import {
  gridColumnUsesRawFilterEquality,
  parseGridFilterConditionInput,
  type GridFilterConditionError,
} from '../grid_filter_condition'
import { resolveDropdownPopupLayout } from '../../dropdown'

export type GridFilterPopupMode = 'values' | 'condition'
type HoverTarget =
  | 'values-tab'
  | 'condition-tab'
  | 'select-all'
  | 'clear'
  | 'operator'
  | 'cancel'
  | 'apply'
  | null
type KeyboardTarget = 'clear' | 'values-tab' | 'condition-tab' | 'input' | 'list' | 'operator' | 'cancel' | 'apply'
type PressTarget = Exclude<HoverTarget, null>

export interface GridFilterPopupOptions {
  owner: object
  column: GridColumnDef
  getLayout: (popupContext: PopupContext) => { x: number; y: number; w: number; h: number }
  initialRule: GridFilterRule | null
  initialValue: string
  initialMode?: GridFilterPopupMode
  values: readonly GridFilterValue[]
  valuesTruncated: boolean
  onApply: (rule: GridFilterRule | null) => void
  onClose: () => void
  onInvalidate: () => void
  onRequestPaint: () => void
}

export interface GridFilterPopupResolvedLayout {
  title: RectLike
  clearAction: RectLike
  valuesTab: RectLike
  conditionTab: RectLike
  valuesInput: RectLike
  conditionOperator: RectLike
  conditionInput: RectLike
  summary: RectLike
  valuesList: RectLike
  scrollbar: RectLike
  footer: RectLike
  cancelButton: RectLike
  applyButton: RectLike
}

export function resolveGridFilterPopupPreferredHeight(
  style: GridFilterPopupStyleTokens,
  mode: GridFilterPopupMode,
  candidateCount: number,
): number {
  if (mode === 'condition') return style.conditionHeight
  const visibleRows = Math.max(1, Math.min(style.maxVisibleValueRows, candidateCount + 1))
  const valuesListY = style.padding + style.titleHeight + style.sectionGap + style.tabHeight +
    style.sectionGap + style.inputHeight + style.sectionGap + style.summaryHeight + style.sectionGap
  return valuesListY + visibleRows * style.rowHeight + style.sectionGap + style.footerHeight
}

export function resolveGridFilterPopupMinimumHeight(
  style: GridFilterPopupStyleTokens,
  mode: GridFilterPopupMode,
): number {
  return mode === 'condition'
    ? style.conditionHeight
    : resolveGridFilterPopupPreferredHeight(style, 'values', 1)
}

export function resolveGridFilterPopupLayout(
  bounds: RectLike,
  style: GridFilterPopupStyleTokens,
  scrollbarWidth: number,
): GridFilterPopupResolvedLayout {
  const horizontalPadding = Math.min(style.padding, Math.max(0, bounds.w / 2))
  const contentX = bounds.x + horizontalPadding
  const contentWidth = Math.max(0, bounds.w - horizontalPadding * 2)
  // Keep the two modes' shared controls aligned, even when the popup is
  // clipped. Distribute a shortage over the four gaps of the condition form.
  const shortage = Math.max(0, style.conditionHeight - bounds.h)
  const gap = Math.max(0, style.sectionGap - Math.ceil(shortage / 4))
  const title = { x: contentX, y: bounds.y + style.padding, w: contentWidth, h: style.titleHeight }
  const clearActionWidth = Math.min(style.clearActionWidth, contentWidth)
  const clearAction = {
    x: contentX + contentWidth - clearActionWidth,
    y: title.y + (title.h - style.clearActionHeight) / 2,
    w: clearActionWidth,
    h: style.clearActionHeight,
  }
  const tabsY = title.y + title.h + gap
  const tabGap = Math.min(style.tabGap, contentWidth)
  const tabWidth = Math.max(0, (contentWidth - tabGap) / 2)
  const valuesTab = { x: contentX, y: tabsY, w: tabWidth, h: style.tabHeight }
  const conditionTab = {
    x: valuesTab.x + valuesTab.w + tabGap,
    y: tabsY,
    w: tabWidth,
    h: style.tabHeight,
  }
  const firstEditorY = tabsY + style.tabHeight + gap
  const valuesInput = { x: contentX, y: firstEditorY, w: contentWidth, h: style.inputHeight }
  const conditionOperator = { ...valuesInput }
  const conditionInput = {
    x: contentX,
    y: conditionOperator.y + conditionOperator.h + gap,
    w: contentWidth,
    h: style.inputHeight,
  }
  // On very short displays spend the remaining space on scrollable values.
  const showCount = bounds.h >= resolveGridFilterPopupPreferredHeight(style, 'values', 0)
  const summary = {
    x: contentX,
    y: valuesInput.y + valuesInput.h + gap,
    w: contentWidth,
    h: showCount ? style.summaryHeight : 0,
  }
  const footerHeight = Math.min(style.footerHeight, Math.max(0, bounds.h))
  const footer = {
    x: bounds.x,
    y: bounds.y + bounds.h - footerHeight,
    w: bounds.w,
    h: footerHeight,
  }
  const listY = summary.y + summary.h + (showCount ? gap : 0)
  const resolvedScrollbarWidth = Math.min(Math.max(0, scrollbarWidth), contentWidth)
  const scrollbarX = contentX + contentWidth - resolvedScrollbarWidth
  const valuesList = {
    x: contentX,
    y: listY,
    w: Math.max(0, scrollbarX - style.scrollbarGap - contentX),
    h: Math.max(0, footer.y - gap - listY),
  }
  const scrollbar = {
    x: scrollbarX,
    y: listY,
    w: resolvedScrollbarWidth,
    h: valuesList.h,
  }
  const buttonHeight = Math.min(style.buttonHeight, footer.h)
  const buttonY = footer.y + (footer.h - buttonHeight) / 2
  const buttonGap = Math.min(style.sectionGap, contentWidth)
  const buttonAreaWidth = Math.max(0, contentWidth - buttonGap)
  const buttonWidth = Math.min(style.buttonWidth, buttonAreaWidth / 2)
  const applyButton = {
    x: bounds.x + bounds.w - horizontalPadding - buttonWidth,
    y: buttonY,
    w: buttonWidth,
    h: buttonHeight,
  }
  const cancelButton = {
    x: applyButton.x - buttonGap - buttonWidth,
    y: buttonY,
    w: buttonWidth,
    h: buttonHeight,
  }
  const bodyBottom = Math.max(bounds.y, footer.y)
  const clipBodyRect = (rect: RectLike): RectLike => {
    const y = Math.min(bodyBottom, Math.max(bounds.y, rect.y))
    return {
      ...rect,
      y,
      h: Math.max(0, Math.min(bodyBottom, rect.y + rect.h) - y),
    }
  }
  return {
    title: clipBodyRect(title),
    clearAction: clipBodyRect(clearAction),
    valuesTab: clipBodyRect(valuesTab),
    conditionTab: clipBodyRect(conditionTab),
    valuesInput: clipBodyRect(valuesInput),
    conditionOperator: clipBodyRect(conditionOperator),
    conditionInput: clipBodyRect(conditionInput),
    summary: clipBodyRect(summary),
    valuesList: clipBodyRect(valuesList),
    scrollbar: clipBodyRect(scrollbar),
    footer,
    cancelButton,
    applyButton,
  }
}

export class GridFilterPopup extends PopupPanelShell implements Popup {
  private readonly _owner: object
  private readonly _column: GridColumnDef
  private readonly _getLayout: GridFilterPopupOptions['getLayout']
  private readonly _values: GridFilterValue[]
  private readonly _valuesTruncated: boolean
  private readonly _onApply: GridFilterPopupOptions['onApply']
  private readonly _onClose: GridFilterPopupOptions['onClose']
  private readonly _onRequestPaint: GridFilterPopupOptions['onRequestPaint']
  private readonly _operators: GridFilterOperator[]
  private readonly _selectedKeys = new Set<string>()
  private readonly _initialValueRule: GridFilterRule | null
  private readonly _unlistedRuleValues: unknown[] = []
  private readonly _scrollbarController = new ScrollbarAxisController('vertical')
  private readonly _scrollbar = this._scrollbarController.state
  private readonly _normalizedValueTexts: string[]
  private readonly _canClear: boolean
  private readonly _operatorMenu: GridFilterOperatorPopup
  private _mode: GridFilterPopupMode
  private _operator: GridFilterOperator
  private _conditionText: string
  private _searchText = ''
  private _filteredNeedle: string | null = null
  private _filteredValueCache: GridFilterValue[] = []
  private _filteredValueCacheShowsCounts = false
  private _scrollY = 0
  private _focusedValueIndex = -1
  private _hoveredValueIndex = -1
  private _hoverTarget: HoverTarget = null
  private _pressedTarget: PressTarget | null = null
  private _pressedValueIndex: number | null = null
  private _activePointerId: number | null = null
  private _inputPointerActive = false
  private _operatorMenuDismissedByTrigger = false
  private _keyboardTarget: KeyboardTarget = 'input'
  private _selectionChanged = false
  readonly input: PopupTextInput

  constructor(options: GridFilterPopupOptions) {
    super()
    this._owner = options.owner
    this._column = options.column
    this._getLayout = options.getLayout
    this._values = options.values.map(value => ({ ...value }))
    this._normalizedValueTexts = this._values.map(value => value.text.toLocaleLowerCase())
    this._valuesTruncated = options.valuesTruncated
    this._onApply = options.onApply
    this._onClose = options.onClose
    this._onRequestPaint = options.onRequestPaint
    this._operators = operatorsForColumn(options.column)
    const initialRuleUsesRawEquality =
      options.initialRule?.operator === 'equals' &&
      gridColumnUsesRawFilterEquality(options.column)
    const initialRuleUsesValueMode =
      initialRuleUsesRawEquality ||
      options.initialRule?.operator === 'in' ||
      options.initialRule?.operator === 'notIn'
    this._initialValueRule = initialRuleUsesValueMode && options.initialRule
      ? {
        ...options.initialRule,
        values: options.initialRule.values ? [...options.initialRule.values] : undefined,
      }
      : null
    this._operator = this.normalizeOperator(options.initialRule?.operator ?? defaultOperatorForColumn(options.column))
    this._conditionText = options.initialRule
      ? this.ruleToInputText(options.initialRule)
      : options.initialValue
    this._canClear = !!options.initialRule || options.initialValue.trim().length > 0
    this._mode = initialRuleUsesValueMode
      ? 'values'
      : options.initialMode ?? (options.initialRule
        ? 'condition'
        : options.initialValue
          ? 'condition'
          : 'values')
    this.initializeSelectedValues(this._initialValueRule ?? options.initialRule)
    this.input = new PopupTextInput(() => options.onInvalidate())
    this.input.setValue(this._mode === 'values' ? this._searchText : this._conditionText)
    this._operatorMenu = new GridFilterOperatorPopup({
      owner: this._owner,
      parent: this,
      getAnchor: popupContext => this.resolveLayout(popupContext).conditionOperator,
      getOperators: () => this._operators,
      getSelectedOperator: () => this._operator,
      onSelect: operator => this.selectOperator(operator),
      onTab: direction => this.moveKeyboardFocus(direction),
      onTriggerPointerDown: () => {
        this._operatorMenuDismissedByTrigger = true
      },
      onRequestPaint: this._onRequestPaint,
    })
  }

  get operator(): GridFilterOperator { return this._operator }
  get valueText(): string { return this._conditionText }
  get mode(): GridFilterPopupMode { return this._mode }

  open(): void {
    if (this.popupOpen) this.close()
    this.openPopup({ owner: this._owner })
    this.focusPrimaryEditor()
  }

  debugState(): {
    mode: GridFilterPopupMode
    operator: GridFilterOperator
    valueText: string
    searchText: string
    selectedCount: number
    candidateCount: number
    filteredCount: number
    valuesTruncated: boolean
    inputSessionActive: boolean
    operatorNeedsValue: boolean
    operatorMenuVisible: boolean
    conditionValid: boolean
    conditionError?: GridFilterConditionError
    keyboardTarget: KeyboardTarget
    scrollY: number
  } {
    const condition = this.conditionParseResult()
    return {
      mode: this._mode,
      operator: this._operator,
      valueText: this._conditionText,
      searchText: this._searchText,
      selectedCount: this._selectedKeys.size,
      candidateCount: this._values.length,
      filteredCount: this.filteredValues().length,
      valuesTruncated: this._valuesTruncated,
      inputSessionActive: this.input.input.hasSession,
      operatorNeedsValue: this.operatorNeedsValue(),
      operatorMenuVisible: this._operatorMenu.visible,
      conditionValid: condition.valid,
      conditionError: condition.error,
      keyboardTarget: this._keyboardTarget,
      scrollY: this._scrollY,
    }
  }

  protected override getPanelLayout(popupContext: PopupContext): PopupPanelLayout {
    const layout = this._getLayout(popupContext)
    return {
      panelX: layout.x,
      panelY: layout.y,
      panelW: layout.w,
      panelH: layout.h,
    }
  }

  onPointerDown(event: PointerEvent, popupContext: PopupContext): void {
    if (!isPrimaryPointerButton(event)) return
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    const layout = this.resolveLayout(popupContext)
    this.clearPressedState()
    const operatorMenuDismissedByTrigger = this._operatorMenuDismissedByTrigger
    this._operatorMenuDismissedByTrigger = false
    if (this._canClear && pointInRect(event.position, layout.clearAction)) {
      this.beginControlPress('clear', event)
      return
    }
    if (pointInRect(event.position, layout.valuesTab)) {
      this.beginControlPress('values-tab', event)
      return
    }
    if (pointInRect(event.position, layout.conditionTab)) {
      this.beginControlPress('condition-tab', event)
      return
    }
    if (pointInRect(event.position, layout.cancelButton)) {
      this.beginControlPress('cancel', event)
      return
    }
    if (this.canApply() && pointInRect(event.position, layout.applyButton)) {
      this.beginControlPress('apply', event)
      return
    }

    if (this._mode === 'values') {
      if (this.input.hitTest(event.position, layout.valuesInput)) {
        this._keyboardTarget = 'input'
        this.beginInputPress(event)
        this.input.handlePointerDown(
          event.position,
          layout.valuesInput,
          event.clickCount,
        )
        return
      }
      if (pointInRect(event.position, layout.scrollbar)) {
        this._keyboardTarget = 'list'
        this._scrollY = this.effectiveScrollY(popupContext, layout.valuesList)
        const geometry = this.scrollbarGeometry(layout, popupContext)
        const result = this._scrollbarController.beginPointer(event.position, geometry, pointerKey(event))
        if (result.scrollOffset !== undefined) this._scrollY = result.scrollOffset
        if (result.dragStarted) {
          this._activePointerId = event.pointerId
          event.setPointerCapture?.()
        }
        this._onRequestPaint()
        return
      }
      const itemIndex = this.valueIndexAt(event.position, layout, popupContext)
      if (itemIndex === -2) {
        this._keyboardTarget = 'list'
        this._focusedValueIndex = -2
        this.beginValuePress(itemIndex, event)
      } else if (itemIndex >= 0) {
        this._keyboardTarget = 'list'
        this._focusedValueIndex = itemIndex
        this.beginValuePress(itemIndex, event)
      }
      return
    }

    if (pointInRect(event.position, layout.conditionOperator)) {
      this._keyboardTarget = 'operator'
      this.input.endSession()
      if (operatorMenuDismissedByTrigger) {
        this._onRequestPaint()
        return
      }
      this.beginControlPress('operator', event)
      return
    }
    if (this.operatorNeedsValue() && this.input.hitTest(event.position, layout.conditionInput)) {
      this._keyboardTarget = 'input'
      this.beginInputPress(event)
      this.input.handlePointerDown(
        event.position,
        layout.conditionInput,
        event.clickCount,
      )
    }
  }

  onPointerMove(event: PointerEvent, popupContext: PopupContext): void {
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    if (this._inputPointerActive) {
      this.input.handlePointerMove(event.position)
      return
    }
    const layout = this.resolveLayout(popupContext)
    if (this._scrollbar.dragging) {
      const result = this._scrollbarController.updatePointer(
        event.position,
        this.scrollbarGeometry(layout, popupContext),
        pointerKey(event),
      )
      this._scrollY = result.scrollOffset ?? this._scrollY
      this._onRequestPaint()
      return
    }
    const scrollbarHoverChanged = this._scrollbarController.updateHover(
      event.position,
      this.scrollbarGeometry(layout, popupContext),
    )
    const nextValueIndex = this._mode === 'values'
      ? this.valueIndexAt(event.position, layout, popupContext)
      : -1
    const nextHoverTarget = this.resolveHoverTarget(event.position, layout, nextValueIndex)
    const pressCanceled =
      (this._pressedTarget !== null && nextHoverTarget !== this._pressedTarget) ||
      (this._pressedValueIndex !== null && nextValueIndex !== this._pressedValueIndex)
    if (pressCanceled) {
      this.clearPressedState()
      this._activePointerId = null
      event.releasePointerCapture?.()
    }
    if (
      nextValueIndex !== this._hoveredValueIndex ||
      nextHoverTarget !== this._hoverTarget ||
      scrollbarHoverChanged
    ) {
      this._hoveredValueIndex = nextValueIndex
      this._hoverTarget = nextHoverTarget
      this._onRequestPaint()
    } else if (pressCanceled) {
      this._onRequestPaint()
    }
  }

  onPointerUp(event: PointerEvent, popupContext: PopupContext): void {
    if (!isPrimaryPointerButton(event)) return
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    if (this._inputPointerActive) {
      this.input.handlePointerUp()
      this._inputPointerActive = false
      this._activePointerId = null
      event.releasePointerCapture?.()
      this._onRequestPaint()
      return
    }
    if (this._scrollbar.dragging) {
      this._scrollbarController.endPointer(
        event.position,
        this.scrollbarGeometry(this.resolveLayout(popupContext), popupContext),
        pointerKey(event),
      )
      this._activePointerId = null
      event.releasePointerCapture?.()
      this._onRequestPaint()
      return
    }
    const layout = this.resolveLayout(popupContext)
    const pressedTarget = this._pressedTarget
    const pressedValueIndex = this._pressedValueIndex
    this.clearPressedState()
    this._activePointerId = null
    event.releasePointerCapture?.()
    if (pressedTarget) {
      const hoveredTarget = this.resolveHoverTarget(
        event.position,
        layout,
        this._mode === 'values' ? this.valueIndexAt(event.position, layout, popupContext) : -1,
      )
      if (hoveredTarget === pressedTarget) this.activatePointerTarget(pressedTarget)
    } else if (
      pressedValueIndex !== null &&
      this.valueIndexAt(event.position, layout, popupContext) === pressedValueIndex
    ) {
      if (pressedValueIndex === -2) this.toggleAllFilteredValues()
      else this.toggleValue(pressedValueIndex)
    }
    this._onRequestPaint()
  }

  onPointerCancel(event: PointerEvent, _popupContext: PopupContext): void {
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    if (this._inputPointerActive) {
      this.input.handlePointerCancel()
      this._inputPointerActive = false
    }
    if (this._scrollbar.dragging) event.releasePointerCapture?.()
    this._scrollbarController.cancelPointer(pointerKey(event))
    this.clearPressedState()
    this._activePointerId = null
    event.releasePointerCapture?.()
    this._onRequestPaint()
  }

  private readonly valuesScroll = new VerticalScrollTarget(
    () => this._scrollY,
    offset => { this._scrollY = offset },
  )

  onWheel(event: WheelPointerEvent, popupContext: PopupContext): boolean {
    if (this._mode !== 'values') return false
    const layout = this.resolveLayout(popupContext)
    if (!pointInRect(event.position, layout.valuesList)) return false
    if (event.deltaY === 0) return false
    const limit = this.clampScrollY(Number.POSITIVE_INFINITY, popupContext, layout.valuesList)
    if (limit <= 0) return false
    const delta = event.scrollInput ? event : scrollPixels(event, deriveGridFilterPopupStyle(popupContext.theme).rowHeight * 3)
    if (PopupManager.instance.scrollChild(this, this.valuesScroll.withLimit(limit), delta, popupContext)) this._onRequestPaint()
    return true
  }

  onOutsidePointerDown(): boolean {
    this.close()
    return true
  }

  override onEscape(event: KeyboardEvent): boolean {
    if (!this.visible) return false
    if (this.isComposingKeyEvent(event)) {
      event.preventDefault()
      return true
    }
    this.close()
    return true
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (!this.visible) return false
    if (this.isComposingKeyEvent(event)) {
      if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault()
      return event.key === 'Enter' || event.key === 'Escape'
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      this.moveKeyboardFocus(event.shiftKey ? -1 : 1)
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.close()
      return true
    }
    if (
      (this._keyboardTarget === 'values-tab' || this._keyboardTarget === 'condition-tab') &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      event.preventDefault()
      this.setKeyboardTarget(event.key === 'ArrowLeft' ? 'values-tab' : 'condition-tab')
      return true
    }
    if (
      this._keyboardTarget === 'operator' &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    ) {
      event.preventDefault()
      this.openOperatorMenu(event.key === 'ArrowUp' ? 'last' : 'selected')
      return true
    }
    if (this._mode === 'values' && this._keyboardTarget === 'list') {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        this.moveFocusedValue(event.key === 'ArrowDown' ? 1 : -1)
        return true
      }
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        const values = this.filteredValues()
        this._focusedValueIndex = event.key === 'Home' ? -2 : Math.max(-2, values.length - 1)
        this.ensureFocusedValueVisible(this.popupContext)
        this._onRequestPaint()
        return true
      }
      if (event.key === 'PageDown' || event.key === 'PageUp') {
        event.preventDefault()
        this.moveFocusedValuePage(event.key === 'PageDown' ? 1 : -1)
        return true
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        if (this._focusedValueIndex === -2) this.toggleAllFilteredValues()
        else if (this._focusedValueIndex >= 0) this.toggleValue(this._focusedValueIndex)
        return true
      }
    }
    if (
      (event.key === 'Enter' || event.key === ' ') &&
      this._keyboardTarget !== 'input'
    ) {
      event.preventDefault()
      this.activateKeyboardTarget()
      return true
    }
    if (event.key === 'Enter' && this._keyboardTarget === 'input') {
      event.preventDefault()
      this.applyAndClose()
      return true
    }
    return false
  }

  paint(context: PaintContext): void {
    if (!this.visible) return
    const popupContext = this.popupContext
    const layout = this._getLayout(popupContext)
    const popup = derivePopupStyle(context.theme)
    const filterStyle = deriveGridFilterPopupStyle(context.theme)
    const inputStyle = deriveTextInputStyle(context.theme)
    const resolvedLayout = this.resolveLayout(popupContext, layout)
    const dl = new DrawList(context)
    drawPopupPanel(dl, layout.x, layout.y, layout.w, layout.h, popup)

    dl.pushClip(
      layout.x,
      layout.y,
      Math.max(0, layout.w),
      Math.max(0, resolvedLayout.footer.y - layout.y),
    )
    const title = resolvedLayout.title
    const titleWidth = resolvedLayout.clearAction.x - filterStyle.sectionGap - title.x
    if (titleWidth > 0 && title.h > 0) {
      dl.pushClip(title.x, title.y, titleWidth, title.h)
      paintSingleLineText(dl, {
        text: this._column.title, x: title.x, y: title.y + title.h / 2, maxWidth: titleWidth,
        color: popup.text, fontSize: popup.fontSize + 2, fontFamily: popup.fontFamily, fontWeight: 600,
      })
      dl.popClip()
    }
    this.paintTextAction(
      dl,
      resolvedLayout.clearAction,
      '清除筛选',
      this._hoverTarget === 'clear',
      this._pressedTarget === 'clear',
      this._keyboardTarget === 'clear',
      !this._canClear,
      filterStyle,
      inputStyle,
    )
    this.paintTab(
      dl,
      resolvedLayout.valuesTab,
      '值筛选',
      this._mode === 'values',
      this._hoverTarget === 'values-tab',
      this._pressedTarget === 'values-tab',
      this._keyboardTarget === 'values-tab',
      filterStyle,
    )
    this.paintTab(
      dl,
      resolvedLayout.conditionTab,
      '条件筛选',
      this._mode === 'condition',
      this._hoverTarget === 'condition-tab',
      this._pressedTarget === 'condition-tab',
      this._keyboardTarget === 'condition-tab',
      filterStyle,
    )

    if (this._mode === 'values') {
      this.paintValuesMode(context, dl, resolvedLayout, popupContext)
    } else {
      this.paintConditionMode(context, dl, resolvedLayout)
    }
    dl.popClip()

    const footer = resolvedLayout.footer
    pushSurfaceInnerClip(dl, { x: layout.x, y: layout.y, width: layout.w, height: layout.h },
      popup.borderRadius, resolveHairlineWidth(context.ctx, 1))
    dl.fillRect(footer.x, footer.y, footer.w, footer.h, filterStyle.footerBg)
    paintPickerFooterButtons<'cancel' | 'apply'>(dl, context.theme,
      { x: footer.x, y: footer.y, width: footer.w, height: footer.h }, {
        padding: filterStyle.padding, separator: filterStyle.footerBorder, borderRadius: popup.borderRadius,
        fontFamily: popup.fontFamily, fontSize: popup.fontSize, text: popup.text, textDisabled: popup.textDisabled,
        footerButtonBg: { normalBg: filterStyle.footerBg, hoveredBg: context.theme.stateHoverOverlay,
          pressedBg: context.theme.statePressedOverlay },
        hoveredKey: this._hoverTarget === 'apply' || this._hoverTarget === 'cancel' ? this._hoverTarget : null,
        buttons: [
          { key: 'cancel', label: '取消', slot: resolvedLayout.cancelButton,
            pressed: this._pressedTarget === 'cancel', focused: this._keyboardTarget === 'cancel' },
          { key: 'apply', label: '确定', role: 'primary', slot: resolvedLayout.applyButton, enabled: this.canApply(),
            pressed: this._pressedTarget === 'apply', focused: this._keyboardTarget === 'apply' },
        ],
      })
    dl.popClip()
  }

  protected override onPopupClose(): void {
    this.input.endSession()
    this._scrollbarController.reset()
    this.clearPressedState()
    this._activePointerId = null
    this._inputPointerActive = false
    this._operatorMenuDismissedByTrigger = false
    this._onClose()
  }

  dispose(): void {
    this.close()
    this._operatorMenu.close()
    this.input.dispose()
  }

  private initializeSelectedValues(rule: GridFilterRule | null): void {
    if (
      rule?.operator === 'equals' &&
      gridColumnUsesRawFilterEquality(this._column)
    ) {
      for (const value of this._values) {
        if (sameGridFilterValue(value.value, rule.value, this._column)) {
          this._selectedKeys.add(value.key)
        }
      }
      this.collectUnlistedRuleValues([rule.value])
      return
    }
    if (rule?.operator === 'in') {
      for (const value of this._values) {
        if ((rule.values ?? []).some(candidate => sameGridFilterValue(value.value, candidate, this._column))) {
          this._selectedKeys.add(value.key)
        }
      }
      this.collectUnlistedRuleValues(rule.values)
      return
    }
    if (rule?.operator === 'notIn') {
      for (const value of this._values) {
        if (!(rule.values ?? []).some(candidate => sameGridFilterValue(value.value, candidate, this._column))) {
          this._selectedKeys.add(value.key)
        }
      }
      this.collectUnlistedRuleValues(rule.values)
      return
    }
    for (const value of this._values) this._selectedKeys.add(value.key)
  }

  private switchMode(mode: GridFilterPopupMode, options: { focusInput?: boolean } = {}): void {
    if (mode === this._mode) {
      if (options.focusInput !== false) this.focusPrimaryEditor()
      return
    }
    this.saveInputValue()
    this._operatorMenu.close()
    this._mode = mode
    this.input.endSession()
    this.input.setValue(mode === 'values' ? this._searchText : this._conditionText)
    if (options.focusInput !== false) this.focusPrimaryEditor()
    this._onRequestPaint()
  }

  private applyAndClose(): void {
    this.saveInputValue()
    if (!this.canApply()) {
      this._onRequestPaint()
      return
    }
    this._onApply(this.draftRule())
    this.close()
  }

  private draftRule(): GridFilterRule | null {
    if (this._mode === 'values') {
      if (!this._selectionChanged && this._initialValueRule) {
        return this._initialValueRule.values
          ? { ...this._initialValueRule, values: [...this._initialValueRule.values] }
          : { ...this._initialValueRule }
      }
      if (this._initialValueRule?.operator === 'notIn' || (this._valuesTruncated && !this._initialValueRule)) {
        const values = [
          ...this._values.filter(value => !this._selectedKeys.has(value.key)).map(value => value.value),
          ...this._unlistedRuleValues,
        ]
        return values.length === 0 ? null : { key: this._column.key, operator: 'notIn', values }
      }
      if (this._selectedKeys.size === this._values.length && this._unlistedRuleValues.length === 0) return null
      return {
        key: this._column.key,
        operator: 'in',
        values: [
          ...this._values.filter(value => this._selectedKeys.has(value.key)).map(value => value.value),
          ...this._unlistedRuleValues,
        ],
      }
    }
    if (!this.operatorNeedsValue()) return { key: this._column.key, operator: this._operator }
    const parsed = this.conditionParseResult()
    if (!parsed.active) return null
    if (!parsed.valid) return null
    return {
      key: this._column.key,
      operator: this._operator,
      value: parsed.value,
      valueTo: parsed.valueTo,
    }
  }

  private conditionParseResult(): ReturnType<typeof parseGridFilterConditionInput> {
    return parseGridFilterConditionInput(this._column, this._operator, this._conditionText)
  }

  private canApply(): boolean {
    return this._mode === 'values' || this.conditionParseResult().valid
  }

  private saveInputValue(): void {
    if (this._mode === 'values') {
      this._searchText = this.input.value
    } else {
      this._conditionText = this.input.value
    }
  }

  private syncInputSession(options: { focus?: boolean } = {}): void {
    if (!this.visible) return
    if (this._mode === 'condition' && !this.operatorNeedsValue()) {
      this.input.endSession()
      return
    }
    const value = this._mode === 'values' ? this._searchText : this._conditionText
    this.input.beginSession({
      value,
      leadingIcon: this._mode === 'values' ? 'search' : undefined,
      placeholder: this._mode === 'values' ? '搜索值...' : placeholderForOperator(this._operator),
      onInput: nextValue => this.updateInputValue(nextValue),
      onCompositionUpdate: () => this._onRequestPaint(),
      onCompositionEnd: nextValue => this.updateInputValue(nextValue),
      onKeyDown: event => { this.onKeyDown(event) },
    })
    this.input.setSelection(0, value.length, {
      cursorPos: value.length,
      syncComposer: true,
    })
    if (options.focus) this.input.focus()
  }

  private selectOperator(operator: GridFilterOperator): void {
    if (!this._operators.includes(operator)) return
    this._operator = operator
    this.input.endSession()
    this.input.setValue(this.operatorNeedsValue() ? this._conditionText : '')
    if (this.operatorNeedsValue()) this.focusPrimaryEditor()
    else this._keyboardTarget = 'operator'
    this._onRequestPaint()
  }

  private openOperatorMenu(initial: GridFilterOperatorPopupInitial = 'selected'): void {
    if (this._mode !== 'condition') return
    this.saveInputValue()
    this.input.endSession()
    this._keyboardTarget = 'operator'
    this._operatorMenu.open(initial)
    this._onRequestPaint()
  }

  private keyboardTargets(): KeyboardTarget[] {
    const targets: KeyboardTarget[] = []
    if (this._canClear) targets.push('clear')
    targets.push('values-tab', 'condition-tab')
    if (this._mode === 'values') targets.push('input', 'list')
    else {
      targets.push('operator')
      if (this.operatorNeedsValue()) targets.push('input')
    }
    targets.push('cancel')
    if (this.canApply()) targets.push('apply')
    return targets
  }

  private moveKeyboardFocus(direction: number): void {
    const targets = this.keyboardTargets()
    const currentIndex = targets.indexOf(this._keyboardTarget)
    const nextIndex = (Math.max(0, currentIndex) + direction + targets.length) % targets.length
    this.setKeyboardTarget(targets[nextIndex]!)
  }

  private setKeyboardTarget(target: KeyboardTarget): void {
    if (target === this._keyboardTarget) return
    this.saveInputValue()
    this._keyboardTarget = target
    if (target === 'input') {
      this.input.setValue(this._mode === 'values' ? this._searchText : this._conditionText)
      this.syncInputSession({ focus: true })
    } else {
      this.input.endSession()
    }
    if (target === 'list' && this._focusedValueIndex < 0 && this.filteredValues().length > 0) {
      this._focusedValueIndex = -2
      this.ensureFocusedValueVisible(this.popupContext)
    }
    this._onRequestPaint()
  }

  private activateKeyboardTarget(): void {
    if (this._keyboardTarget === 'clear') {
      if (!this._canClear) return
      this._onApply(null)
      this.close()
      return
    }
    if (this._keyboardTarget === 'values-tab' || this._keyboardTarget === 'condition-tab') {
      const mode = this._keyboardTarget === 'values-tab' ? 'values' : 'condition'
      this.switchMode(mode, { focusInput: false })
      this.setKeyboardTarget(this._keyboardTarget)
      return
    }
    if (this._keyboardTarget === 'operator') {
      this.openOperatorMenu()
      return
    }
    if (this._keyboardTarget === 'cancel') {
      this.close()
      return
    }
    if (this._keyboardTarget === 'apply' && this.canApply()) this.applyAndClose()
  }

  private focusPrimaryEditor(): void {
    if (this._mode === 'condition' && !this.operatorNeedsValue()) {
      this._keyboardTarget = 'operator'
      this.input.endSession()
      return
    }
    this._keyboardTarget = 'input'
    this.syncInputSession({ focus: true })
  }

  private beginInputPress(event: PointerEvent): void {
    this._inputPointerActive = true
    this._activePointerId = event.pointerId
    event.setPointerCapture?.()
  }

  private beginControlPress(target: PressTarget, event: PointerEvent): void {
    this._inputPointerActive = false
    this._pressedTarget = target
    this._pressedValueIndex = null
    this._activePointerId = event.pointerId
    event.setPointerCapture?.()
    this._onRequestPaint()
  }

  private beginValuePress(valueIndex: number, event: PointerEvent): void {
    this._inputPointerActive = false
    this._pressedTarget = null
    this._pressedValueIndex = valueIndex
    this._activePointerId = event.pointerId
    event.setPointerCapture?.()
    this._onRequestPaint()
  }

  private clearPressedState(): void {
    this._pressedTarget = null
    this._pressedValueIndex = null
  }

  private updateInputValue(nextValue: string): void {
    if (this._mode === 'values') {
      this._searchText = nextValue
      this._filteredNeedle = null
      this._filteredValueCache = []
      this._filteredValueCacheShowsCounts = false
      this._scrollY = 0
      this._focusedValueIndex = -1
    } else {
      this._conditionText = nextValue
    }
    this._onRequestPaint()
  }

  private activatePointerTarget(target: PressTarget): void {
    if (target === 'clear') {
      if (!this._canClear) return
      this._onApply(null)
      this.close()
      return
    }
    if (target === 'values-tab') {
      this.switchMode('values')
      return
    }
    if (target === 'condition-tab') {
      this.switchMode('condition')
      return
    }
    if (target === 'operator') {
      this.openOperatorMenu()
      return
    }
    if (target === 'cancel') {
      this.close()
      return
    }
    if (target === 'apply') {
      if (this.canApply()) this.applyAndClose()
    }
  }

  private moveFocusedValue(direction: 1 | -1): void {
    const values = this.filteredValues()
    if (values.length === 0) return
    if (direction > 0) {
      if (this._focusedValueIndex < -1) this._focusedValueIndex = 0
      else this._focusedValueIndex = Math.min(values.length - 1, this._focusedValueIndex + 1)
    } else {
      if (this._focusedValueIndex <= 0) this._focusedValueIndex = -2
      else this._focusedValueIndex -= 1
    }
    this.ensureFocusedValueVisible(this.popupContext)
    this._onRequestPaint()
  }

  private moveFocusedValuePage(direction: 1 | -1): void {
    const values = this.filteredValues()
    if (values.length === 0) return
    const popupContext = this.popupContext
    const list = this.resolveLayout(popupContext).valuesList
    const rowHeight = deriveGridFilterPopupStyle(popupContext.theme).rowHeight
    const page = Math.max(1, Math.floor(list.h / rowHeight) - 1)
    const current = this._focusedValueIndex < -1 ? -1 : this._focusedValueIndex
    const next = current + direction * page
    const clamped = Math.max(-1, Math.min(values.length - 1, next))
    this._focusedValueIndex = clamped < 0 ? -2 : clamped
    this.ensureFocusedValueVisible(popupContext, list)
    this._onRequestPaint()
  }

  private isComposingKeyEvent(event: KeyboardEvent): boolean {
    return isImeCompositionKey(event) || this.input.composing
  }

  private toggleValue(filteredIndex: number): void {
    const value = this.filteredValues()[filteredIndex]
    if (!value) return
    if (this._selectedKeys.has(value.key)) this._selectedKeys.delete(value.key)
    else this._selectedKeys.add(value.key)
    this._selectionChanged = true
    this._onRequestPaint()
  }

  private toggleAllFilteredValues(): void {
    const values = this.filteredValues()
    const allSelected = values.length > 0 && values.every(value => this._selectedKeys.has(value.key))
    for (const value of values) {
      if (allSelected) this._selectedKeys.delete(value.key)
      else this._selectedKeys.add(value.key)
    }
    if (values.length > 0) this._selectionChanged = true
    this._onRequestPaint()
  }

  private collectUnlistedRuleValues(values: unknown[] | undefined): void {
    for (const candidate of values ?? []) {
      if (!this._values.some(value => sameGridFilterValue(value.value, candidate, this._column))) {
        this._unlistedRuleValues.push(candidate)
      }
    }
  }

  private filteredValues(): GridFilterValue[] {
    const needle = this._searchText.trim().toLocaleLowerCase()
    if (needle === this._filteredNeedle) return this._filteredValueCache
    this._filteredNeedle = needle
    this._filteredValueCache = needle
      ? this._values.filter((_value, index) => this._normalizedValueTexts[index]?.includes(needle))
      : this._values
    const firstCount = this._filteredValueCache[0]?.count
    this._filteredValueCacheShowsCounts =
      this._filteredValueCache.length > 1 &&
      this._filteredValueCache.some(value => value.count !== firstCount)
    return this._filteredValueCache
  }

  private paintValuesMode(
    context: PaintContext,
    dl: DrawList,
    resolvedLayout: GridFilterPopupResolvedLayout,
    popupContext: PopupContext,
  ): void {
    const popup = derivePopupStyle(context.theme)
    const filterStyle = deriveGridFilterPopupStyle(context.theme)
    const values = this.filteredValues()
    const showCounts = this._filteredValueCacheShowsCounts
    const scrollY = this.effectiveScrollY(popupContext, resolvedLayout.valuesList)
    this.input.paint(context, resolvedLayout.valuesInput, context.theme, { focused: this._keyboardTarget === 'input' })
    const summary = this._valuesTruncated
      ? `仅显示前 ${this._values.length} 个唯一值；搜索限于已加载项`
      : `${values.length} 个值`
    if (resolvedLayout.summary.h > 0) dl.fillText(
      summary,
      resolvedLayout.summary.x,
      resolvedLayout.summary.y + resolvedLayout.summary.h / 2,
      deriveSemanticTextStyle(context.theme).auxiliary,
      filterStyle.secondaryFontSize,
      popup.fontFamily,
      'left',
      'middle',
    )

    const list = resolvedLayout.valuesList
    const contentHeight = this.listContentHeight(popupContext)
    dl.pushClip(list.x, list.y, list.w, list.h)
    if (values.length === 0) {
      dl.fillText(
        '没有匹配值',
        list.x + list.w / 2,
        list.y + list.h / 2,
        deriveSemanticTextStyle(context.theme).auxiliary,
        filterStyle.secondaryFontSize,
        popup.fontFamily,
        'center',
        'middle',
      )
    }
    const firstRow = Math.max(0, Math.floor(scrollY / filterStyle.rowHeight) - 1)
    const lastRow = Math.min(values.length, Math.ceil((scrollY + list.h) / filterStyle.rowHeight))
    const selectAllY = list.y - scrollY
    if (values.length > 0 && selectAllY + filterStyle.rowHeight >= list.y) {
      this.paintValueRow(context, dl, list.x, selectAllY, list.w, '全选', this.selectAllState(values), -2)
      const edge = selectAllY + filterStyle.rowHeight
      if (list.w > filterStyle.padding * 2) dl.line(list.x + filterStyle.padding, edge,
        list.x + list.w - filterStyle.padding, edge, filterStyle.footerBorder, 1)
    }
    for (let index = firstRow; index < lastRow; index++) {
      const value = values[index]
      if (!value) continue
      const rowY = list.y + filterStyle.rowHeight * (index + 1) - scrollY
      this.paintValueRow(
        context,
        dl,
        list.x,
        rowY,
        list.w,
        value.text,
        this._selectedKeys.has(value.key) ? 'checked' : 'unchecked',
        index,
        showCounts ? value.count : undefined,
      )
    }
    dl.popClip()

    const scrollbarRect = resolvedLayout.scrollbar
    paintVBar({
      dl,
      style: deriveScrollbarStyle(context.theme),
      trackX: scrollbarRect.x,
      trackY: scrollbarRect.y,
      trackW: scrollbarRect.w,
      trackH: scrollbarRect.h,
      viewSize: list.h,
      contentSize: contentHeight,
      scrollOffset: scrollY,
      state: this._scrollbar,
    })
  }

  private paintConditionMode(
    context: PaintContext,
    dl: DrawList,
    resolvedLayout: GridFilterPopupResolvedLayout,
  ): void {
    const popup = derivePopupStyle(context.theme)
    const input = deriveTextInputStyle(context.theme)
    const dropdown = deriveDropdownStyle(context.theme)
    const filterStyle = deriveGridFilterPopupStyle(context.theme)
    const opRect = resolvedLayout.conditionOperator
    const operatorFocused = this._keyboardTarget === 'operator' || this._operatorMenu.visible
    const operatorHovered = this._hoverTarget === 'operator'
    const operatorPressed = this._pressedTarget === 'operator'
    const operatorState = { focused: operatorFocused, hovered: operatorHovered, pressed: operatorPressed }
    const finish = surfaceFinish(context.theme, operatorPressed ? 'inset' : 'satin')
    const operatorWidth = operatorFocused ? focusStrokeWidth(context.theme) : input.borderWidth
    const border = resolveBgColor(input.inputBorder, operatorState)
    if (finish) {
      const background = operatorHovered ? context.theme.surfaceControlHover : context.theme.surfaceControl
      dl.fillAndStrokeRect(opRect.x, opRect.y, opRect.w, opRect.h, background, border, operatorWidth, input.borderRadius, finish)
    } else {
      dl.fillRect(opRect.x, opRect.y, opRect.w, opRect.h, resolveBgColor(input.inputBg, operatorState), input.borderRadius)
      dl.strokeRect(opRect.x, opRect.y, opRect.w, opRect.h, border, operatorWidth, input.borderRadius)
    }
    const arrowX = opRect.x + opRect.w - filterStyle.controlTextPadding
    const arrowY = opRect.y + opRect.h / 2
    const arrowRadius = Math.max(2, dropdown.fontSize * 0.24)
    const operatorTextX = opRect.x + filterStyle.controlTextPadding
    const operatorTextRight = arrowX - arrowRadius - filterStyle.controlTextPadding
    dl.pushClip(
      operatorTextX,
      opRect.y,
      Math.max(0, operatorTextRight - operatorTextX),
      opRect.h,
    )
    dl.fillText(
      operatorLabel(this._operator),
      operatorTextX,
      opRect.y + opRect.h / 2,
      resolveTextColor(dropdown.itemText, 'normal'),
      dropdown.fontSize,
      dropdown.fontFamily,
      'left',
      'middle',
    )
    dl.popClip()
    const arrowColor = resolveTextColor(dropdown.arrowText, operatorFocused ? 'selected' : 'normal')
    dl.fillPolygon(
      this._operatorMenu.visible
        ? [
          { x: arrowX, y: arrowY - arrowRadius },
          { x: arrowX - arrowRadius, y: arrowY + arrowRadius },
          { x: arrowX + arrowRadius, y: arrowY + arrowRadius },
        ]
        : [
          { x: arrowX, y: arrowY + arrowRadius },
          { x: arrowX - arrowRadius, y: arrowY - arrowRadius },
          { x: arrowX + arrowRadius, y: arrowY - arrowRadius },
        ],
      arrowColor,
    )
    if (this.operatorNeedsValue()) {
      this.input.paint(context, resolvedLayout.conditionInput, context.theme, {
        focused: this._keyboardTarget === 'input',
        status: this.conditionParseResult().valid ? 'default' : 'error',
      })
    } else {
      dl.fillText(
        '该条件不需要输入值',
        resolvedLayout.conditionInput.x,
        resolvedLayout.conditionInput.y + resolvedLayout.conditionInput.h / 2,
        deriveSemanticTextStyle(context.theme).auxiliary,
        popup.fontSize,
        popup.fontFamily,
        'left',
        'middle',
      )
    }
  }

  private paintValueRow(
    context: PaintContext,
    dl: DrawList,
    x: number,
    y: number,
    width: number,
    text: string,
    state: 'checked' | 'unchecked' | 'indeterminate',
    valueIndex: number,
    count?: number,
  ): void {
    const popup = derivePopupStyle(context.theme)
    const filterStyle = deriveGridFilterPopupStyle(context.theme)
    const checkbox = deriveCheckboxStyle(context.theme)
    const hovered = valueIndex === -2
      ? this._hoverTarget === 'select-all'
      : valueIndex === this._hoveredValueIndex
    const focused = this._keyboardTarget === 'list' && valueIndex === this._focusedValueIndex
    const pressed = valueIndex === this._pressedValueIndex
    if (hovered || focused || pressed) {
      dl.fillRect(
        x,
        y,
        width,
        filterStyle.rowHeight,
        resolveBgColor(checkbox.boxBg, { hovered, focused, pressed }),
        filterStyle.rowRadius,
      )
    }
    if (focused) paintFocusOutline(dl, context.theme, x, y + 1, width, filterStyle.rowHeight - 2,
      context.theme.focusBorder, filterStyle.rowRadius)
    const boxX = x + filterStyle.padding
    const boxY = y + (filterStyle.rowHeight - filterStyle.checkboxSize) / 2
    const checked = state !== 'unchecked'
    const boxBg = resolveBgColor(checked ? checkbox.checkedBoxBg : checkbox.boxBg, { hovered, focused, pressed })
    const boxBorder = !checked || context.theme.contrastMode === 'high'
      ? resolveBgColor(checkbox.boxBorder, { hovered, focused, pressed })
      : undefined
    paintCheckboxBox(
      dl,
      { x: boxX, y: boxY, width: filterStyle.checkboxSize, height: filterStyle.checkboxSize },
      {
        background: boxBg,
        border: boxBorder,
        borderWidth: filterStyle.borderWidth,
        borderRadius: checkbox.borderRadius,
      },
      {
        checkedProgress: checked ? 1 : 0,
        ...deriveComponentPolicy(context.theme).controlSurface,
      },
    )
    if (state === 'indeterminate') {
      const pad = filterStyle.checkboxSize * 0.25
      const midY = boxY + filterStyle.checkboxSize / 2
      dl.line(
        boxX + pad,
        midY,
        boxX + filterStyle.checkboxSize - pad,
        midY,
        resolveTextColor(checkbox.checkMark, 'selected'),
        filterStyle.checkmarkStrokeWidth,
      )
    } else if (state === 'checked') {
      dl.drawCheckmark(
        boxX,
        boxY,
        filterStyle.checkboxSize,
        resolveTextColor(checkbox.checkMark, 'selected'),
        filterStyle.checkmarkStrokeWidth,
      )
    }
    const textX = boxX + filterStyle.checkboxSize + checkbox.itemSpacing
    const countWidth = count === undefined ? 0 : filterStyle.countWidth
    dl.pushClip(textX, y, Math.max(0, width - (textX - x) - countWidth - filterStyle.padding), filterStyle.rowHeight)
    dl.fillText(text, textX, y + filterStyle.rowHeight / 2, popup.text, popup.fontSize, popup.fontFamily,
      'left', 'middle', valueIndex === -2 ? 600 : undefined)
    dl.popClip()
    if (count !== undefined) {
      dl.fillText(String(count), x + width - filterStyle.padding, y + filterStyle.rowHeight / 2, deriveSemanticTextStyle(context.theme).auxiliary, filterStyle.secondaryFontSize, popup.fontFamily, 'right', 'middle')
    }
  }

  private paintTab(
    dl: DrawList,
    rect: RectLike,
    label: string,
    selected: boolean,
    hovered: boolean,
    pressed: boolean,
    focused: boolean,
    style: GridFilterPopupStyleTokens,
  ): void {
    if (rect.w <= 0 || rect.h <= 0) return
    const state = { selected, hovered, pressed, focused }
    dl.fillRect(rect.x, rect.y, rect.w, rect.h, resolveBgColor(style.tabBg, state), style.rowRadius)
    if (selected) {
      dl.fillRect(
        rect.x + style.controlTextPadding,
        rect.y + rect.h - style.tabIndicatorHeight,
        Math.max(0, rect.w - style.controlTextPadding * 2),
        style.tabIndicatorHeight,
        style.tabIndicator,
        style.tabIndicatorHeight / 2,
      )
    }
    if (focused) {
      paintFocusOutline(dl, dl.theme, rect.x, rect.y, rect.w, rect.h, style.tabFocusBorder, style.rowRadius)
    }
    dl.fillText(
      label,
      rect.x + rect.w / 2,
      rect.y + rect.h / 2,
      resolveTextColor(style.tabText, state),
      style.fontSize,
      style.fontFamily,
      'center',
      'middle',
    )
  }

  private paintTextAction(
    dl: DrawList,
    rect: RectLike,
    label: string,
    hovered: boolean,
    pressed: boolean,
    focused: boolean,
    disabled: boolean,
    style: GridFilterPopupStyleTokens,
    input: ReturnType<typeof deriveTextInputStyle>,
  ): void {
    if (rect.w <= 0 || rect.h <= 0) return
    const state = { focused, hovered, pressed, disabled }
    if (!disabled && (hovered || pressed || focused)) {
      dl.fillRect(rect.x, rect.y, rect.w, rect.h, resolveBgColor(input.inputBg, state), input.borderRadius)
    }
    if (!disabled && focused) {
      paintFocusOutline(dl, dl.theme, rect.x, rect.y, rect.w, rect.h, resolveBgColor(input.inputBorder, state), input.borderRadius)
    }
    dl.fillText(
      label,
      rect.x + rect.w / 2,
      rect.y + rect.h / 2,
      disabled ? input.textDisabled : resolveTextColor(style.actionText, state),
      style.secondaryFontSize,
      style.fontFamily,
      'center',
      'middle',
    )
  }

  private selectAllState(values: GridFilterValue[]): 'checked' | 'unchecked' | 'indeterminate' {
    if (values.length === 0) return 'unchecked'
    const count = values.reduce((total, value) => total + (this._selectedKeys.has(value.key) ? 1 : 0), 0)
    if (count === 0) return 'unchecked'
    if (count === values.length) return 'checked'
    return 'indeterminate'
  }

  private ensureFocusedValueVisible(popupContext: PopupContext, list = this.resolveLayout(popupContext).valuesList): void {
    const style = deriveGridFilterPopupStyle(popupContext.theme)
    const top = this._focusedValueIndex === -2
      ? 0
      : style.rowHeight * (this._focusedValueIndex + 1)
    const bottom = top + style.rowHeight
    if (top < this._scrollY) this._scrollY = top
    else if (bottom > this._scrollY + list.h) this._scrollY = bottom - list.h
    this._scrollY = this.clampScrollY(this._scrollY, popupContext, list)
  }

  private resolveHoverTarget(
    point: { x: number; y: number },
    layout: GridFilterPopupResolvedLayout,
    valueIndex: number,
  ): HoverTarget {
    if (this._canClear && pointInRect(point, layout.clearAction)) return 'clear'
    if (pointInRect(point, layout.valuesTab)) return 'values-tab'
    if (pointInRect(point, layout.conditionTab)) return 'condition-tab'
    if (pointInRect(point, layout.cancelButton)) return 'cancel'
    if (this.canApply() && pointInRect(point, layout.applyButton)) return 'apply'
    if (
      this._mode === 'condition' &&
      pointInRect(point, layout.conditionOperator)
    ) {
      return 'operator'
    }
    if (this._mode === 'values' && valueIndex === -2) return 'select-all'
    return null
  }

  private valueIndexAt(point: { x: number; y: number }, layout: GridFilterPopupResolvedLayout, popupContext: PopupContext): number {
    const list = layout.valuesList
    if (!pointInRect(point, list)) return -1
    if (this.filteredValues().length === 0) return -1
    const style = deriveGridFilterPopupStyle(popupContext.theme)
    const contentRow = Math.floor((point.y - list.y + this.effectiveScrollY(popupContext, list)) / style.rowHeight)
    if (contentRow === 0) return -2
    const index = contentRow - 1
    return index >= 0 && index < this.filteredValues().length ? index : -1
  }

  private listContentHeight(popupContext: PopupContext): number {
    return (this.filteredValues().length + 1) * deriveGridFilterPopupStyle(popupContext.theme).rowHeight
  }

  private clampScrollY(value: number, popupContext: PopupContext, list: RectLike): number {
    return Math.max(0, Math.min(Math.max(0, this.listContentHeight(popupContext) - list.h), value))
  }

  private effectiveScrollY(popupContext: PopupContext, list: RectLike): number {
    return this.clampScrollY(this._scrollY, popupContext, list)
  }

  private normalizeOperator(operator: GridFilterOperator): GridFilterOperator {
    return this._operators.includes(operator) ? operator : this._operators[0]!
  }

  private ruleToInputText(rule: GridFilterRule): string {
    if (rule.operator === 'between') {
      const left = rule.value == null ? '' : String(rule.value)
      const right = rule.valueTo == null ? '' : String(rule.valueTo)
      return `${left}..${right}`
    }
    return rule.value == null ? '' : String(rule.value)
  }

  private operatorNeedsValue(): boolean {
    return this._operator !== 'empty' && this._operator !== 'notEmpty'
  }

  private resolveLayout(popupContext: PopupContext, layout = this._getLayout(popupContext)): GridFilterPopupResolvedLayout {
    return resolveGridFilterPopupLayout(
      layout,
      deriveGridFilterPopupStyle(popupContext.theme),
      deriveScrollbarStyle(popupContext.theme).gutterSize,
    )
  }

  private scrollbarGeometry(layout: GridFilterPopupResolvedLayout, popupContext: PopupContext): ScrollbarGeometry {
    const track = layout.scrollbar
    const list = layout.valuesList
    const style = deriveScrollbarStyle(popupContext.theme)
    const visualThickness = this._scrollbar.dragging
      ? style.thumbPressedThickness
      : this._scrollbar.hovered
        ? style.thumbHoveredThickness
        : style.thumbThickness
    return resolveScrollbarGeometry({
      axis: 'vertical',
      trackRect: { x: track.x, y: track.y, width: track.w, height: track.h },
      viewportSize: list.h,
      contentSize: this.listContentHeight(popupContext),
      scrollOffset: this.effectiveScrollY(popupContext, list),
      visualThickness,
      minThumbLength: style.minThumbLength,
      endInset: style.endInset,
    })
  }
}

type GridFilterOperatorPopupInitial = 'selected' | 'last'

interface GridFilterOperatorPopupOptions {
  owner: object
  parent: Popup
  getAnchor: (popupContext: PopupContext) => RectLike
  getOperators: () => readonly GridFilterOperator[]
  getSelectedOperator: () => GridFilterOperator
  onSelect: (operator: GridFilterOperator) => void
  onTab: (direction: 1 | -1) => void
  onTriggerPointerDown: () => void
  onRequestPaint: () => void
}

class GridFilterOperatorPopup extends PopupPanelShell implements Popup {
  private readonly _scrollbarController = new ScrollbarAxisController('vertical')
  private _keyboardIndex = -1
  private _hoveredIndex = -1
  private _pressedIndex = -1
  private readonly wheelRows = new WheelRows()
  private _scrollOffset = 0
  private _activePointerId: number | null = null

  constructor(private readonly _options: GridFilterOperatorPopupOptions) {
    super()
  }

  open(initial: GridFilterOperatorPopupInitial): void {
    const operators = this._options.getOperators()
    const selectedIndex = operators.indexOf(this._options.getSelectedOperator())
    this._keyboardIndex = initial === 'last'
      ? Math.max(0, operators.length - 1)
      : Math.max(0, selectedIndex)
    this._hoveredIndex = -1
    this._pressedIndex = -1
    this._scrollOffset = 0
    this._activePointerId = null
    this._scrollbarController.reset()
    this.ensureKeyboardVisible(this.popupContext)
    this.openPopup({
      owner: this._options.owner,
      parent: this._options.parent,
    })
  }

  protected override getPanelLayout(popupContext: PopupContext): PopupPanelLayout {
    const layout = this.resolveLayout(popupContext)
    return {
      panelX: layout.rect.x,
      panelY: layout.rect.y,
      panelW: layout.rect.w,
      panelH: layout.rect.h,
    }
  }

  onPointerDown(event: PointerEvent, popupContext: PopupContext): void {
    if (!isPrimaryPointerButton(event)) return
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    const layout = this.resolveLayout(popupContext)
    const list = this.listRect(popupContext, layout)
    const scrollbar = this.scrollbarGeometry(popupContext, list)
    if (scrollbar.maxScroll > 0 && pointInRect(event.position, scrollbar.hitRect)) {
      const result = this._scrollbarController.beginPointer(event.position, scrollbar, pointerKey(event))
      if (result.dragStarted) {
        this._activePointerId = event.pointerId
        event.setPointerCapture?.()
      }
      if (result.scrollOffset !== undefined) {
        this._scrollOffset = Math.round(
          result.scrollOffset / deriveDropdownStyle(popupContext.theme).itemHeight,
        )
      }
      this._options.onRequestPaint()
      return
    }
    const index = this.indexAt(event.position, popupContext, layout, list)
    if (index < 0) return
    this._keyboardIndex = index
    this._pressedIndex = index
    this._activePointerId = event.pointerId
    event.setPointerCapture?.()
    this._options.onRequestPaint()
  }

  onPointerMove(event: PointerEvent, popupContext: PopupContext): void {
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    const layout = this.resolveLayout(popupContext)
    const list = this.listRect(popupContext, layout)
    const scrollbar = this.scrollbarGeometry(popupContext, list)
    if (this._scrollbarController.state.dragging) {
      const result = this._scrollbarController.updatePointer(event.position, scrollbar, pointerKey(event))
      const itemHeight = deriveDropdownStyle(popupContext.theme).itemHeight
      this._scrollOffset = Math.round((result.scrollOffset ?? this._scrollOffset * itemHeight) / itemHeight)
      this._options.onRequestPaint()
      return
    }
    const scrollbarHoverChanged = this._scrollbarController.updateHover(event.position, scrollbar)
    const next = this.indexAt(event.position, popupContext, layout, list)
    const pressCanceled = this._pressedIndex >= 0 && next !== this._pressedIndex
    if (pressCanceled) {
      this._pressedIndex = -1
      this._activePointerId = null
      event.releasePointerCapture?.()
    }
    if (next === this._hoveredIndex) {
      if (pressCanceled || scrollbarHoverChanged) this._options.onRequestPaint()
      return
    }
    this._hoveredIndex = next
    this._options.onRequestPaint()
  }

  onPointerUp(event: PointerEvent, popupContext: PopupContext): void {
    if (!isPrimaryPointerButton(event)) return
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    if (this._scrollbarController.state.dragging) {
      this._scrollbarController.endPointer(event.position, this.scrollbarGeometry(popupContext), pointerKey(event))
      this._activePointerId = null
      event.releasePointerCapture?.()
      this._options.onRequestPaint()
      return
    }
    const pressed = this._pressedIndex
    this._pressedIndex = -1
    this._activePointerId = null
    event.releasePointerCapture?.()
    if (pressed >= 0 && this.indexAt(event.position, popupContext) === pressed) {
      this.selectIndex(pressed)
      return
    }
    this._options.onRequestPaint()
  }

  onPointerCancel(event: PointerEvent): void {
    if (this._activePointerId !== null && this._activePointerId !== event.pointerId) return
    this._scrollbarController.cancelPointer(pointerKey(event))
    this._pressedIndex = -1
    this._activePointerId = null
    event.releasePointerCapture?.()
    this._options.onRequestPaint()
  }

  onWheel(event: WheelPointerEvent, popupContext: PopupContext): boolean {
    if (event.deltaY === 0) return false
    const limit = this.maxScrollOffset(this.resolveLayout(popupContext).visibleRows)
    if (limit <= 0) return false
    const before = this._scrollOffset
    const step = Math.abs(event.deltaY) < 8 ? 1 : 3
    this._scrollOffset = Math.max(
      0,
      Math.min(limit, before + this.wheelRows.take(event, deriveDropdownStyle(popupContext.theme).itemHeight, Math.sign(event.deltaY) * step)),
    )
    if (before !== this._scrollOffset) this._options.onRequestPaint()
    return true
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (!this.visible) return false
    if (event.key === 'Tab') {
      event.preventDefault()
      const direction = event.shiftKey ? -1 : 1
      this.close()
      this._options.onTab(direction)
      return true
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      this.moveKeyboard(event.key === 'ArrowDown' ? 1 : -1)
      return true
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      this._keyboardIndex = event.key === 'Home'
        ? 0
        : Math.max(0, this._options.getOperators().length - 1)
      this.ensureKeyboardVisible(this.popupContext)
      this._options.onRequestPaint()
      return true
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      this.selectIndex(this._keyboardIndex)
      return true
    }
    return false
  }

  onOutsidePointerDown(event: PointerEvent, popupContext: PopupContext): boolean {
    if (pointInRect(event.position, this._options.getAnchor(popupContext))) {
      this._options.onTriggerPointerDown()
    }
    this.close()
    return true
  }

  paint(context: PaintContext): void {
    if (!this.visible) return
    const popupContext = this.popupContext
    const layout = this.resolveLayout(popupContext)
    const popup = derivePopupStyle(context.theme)
    const dropdown = deriveDropdownStyle(context.theme)
    const filterStyle = deriveGridFilterPopupStyle(context.theme)
    const scrollbar = deriveScrollbarStyle(context.theme)
    const operators = this._options.getOperators()
    const selected = this._options.getSelectedOperator()
    const dl = new DrawList(context)
    drawPopupPanel(dl, layout.rect.x, layout.rect.y, layout.rect.w, layout.rect.h, popup)
    const list = this.listRect(popupContext, layout)
    const hasScrollbar = operators.length > layout.visibleRows
    const rowWidth = Math.max(
      0,
      list.w - (hasScrollbar ? scrollbar.gutterSize + dropdown.padding : 0),
    )
    dl.pushClip(list.x, list.y, list.w, list.h)
    for (let visibleIndex = 0; visibleIndex < layout.visibleRows; visibleIndex++) {
      const index = this._scrollOffset + visibleIndex
      const operator = operators[index]
      if (!operator) break
      const row = {
        x: list.x,
        y: list.y + visibleIndex * dropdown.itemHeight,
        w: rowWidth,
        h: dropdown.itemHeight,
      }
      const isSelected = operator === selected
      const hovered = index === this._hoveredIndex
      const focused = index === this._keyboardIndex
      const pressed = index === this._pressedIndex
      const state = { selected: isSelected, hovered, focused, pressed }
      const checkmarkSize = Math.max(10, Math.min(14, Math.round(row.h * 0.45)))
      const checkmarkX = row.x + row.w - row.h * 0.65
      const textX = row.x + dropdown.padding
      const textRight = checkmarkX - dropdown.padding
      const itemBg = resolveBgColor(dropdown.itemBg, state)
      if (itemBg.a > 0 && row.w > 0 && row.h > 2) {
        dl.fillRect(
          row.x,
          row.y + 1,
          row.w,
          row.h - 2,
          itemBg,
          dropdown.itemRadius,
        )
      }
      if (focused) paintFocusOutline(dl, context.theme, row.x, row.y + 1, row.w, row.h - 2,
        context.theme.focusBorder, dropdown.itemRadius)
      dl.pushClip(textX, row.y, Math.max(0, textRight - textX), row.h)
      dl.fillText(
        operatorLabel(operator),
        textX,
        row.y + row.h / 2,
        resolveTextColor(dropdown.itemText, state),
        dropdown.fontSize,
        dropdown.fontFamily,
        'left',
        'middle',
        isSelected ? 500 : undefined,
      )
      dl.popClip()
      if (isSelected && row.w >= checkmarkSize + 12) {
        dl.drawCheckmark(
          checkmarkX,
          row.y + (row.h - checkmarkSize) / 2,
          checkmarkSize,
          dropdown.checkColor,
          1.75,
        )
      }
    }
    dl.popClip()
    if (hasScrollbar) {
      paintVBar({
        dl,
        style: scrollbar,
        trackX: list.x + list.w - scrollbar.gutterSize,
        trackY: list.y,
        trackW: scrollbar.gutterSize,
        trackH: list.h,
        viewSize: list.h,
        contentSize: operators.length * dropdown.itemHeight,
        scrollOffset: this._scrollOffset * dropdown.itemHeight,
        state: this._scrollbarController.state,
      })
    }
  }

  protected override onPopupClose(): void {
    this._scrollbarController.reset()
    this._pressedIndex = -1
    this._hoveredIndex = -1
    this._activePointerId = null
    this._options.onRequestPaint()
  }

  private resolveLayout(popupContext: PopupContext) {
    const anchor = this._options.getAnchor(popupContext)
    const dropdown = deriveDropdownStyle(popupContext.theme)
    const popup = derivePopupStyle(popupContext.theme)
    return resolveDropdownPopupLayout({
      context: popupContext,
      anchorRect: anchor,
      desiredWidth: anchor.w,
      rowCount: this._options.getOperators().length,
      maxVisibleRows: 8,
      rowHeight: dropdown.itemHeight,
      extraHeight: popup.padding * 2,
      minPopupWidth: anchor.w,
      maxPopupWidth: Math.max(48, anchor.w),
    })
  }

  private listRect(popupContext: PopupContext, layout = this.resolveLayout(popupContext)): RectLike {
    const popup = derivePopupStyle(popupContext.theme)
    const dropdown = deriveDropdownStyle(popupContext.theme)
    return {
      x: layout.rect.x + popup.padding,
      y: layout.rect.y + popup.padding,
      w: Math.max(0, layout.rect.w - popup.padding * 2),
      h: layout.visibleRows * dropdown.itemHeight,
    }
  }

  private scrollbarGeometry(popupContext: PopupContext, list = this.listRect(popupContext)): ScrollbarGeometry {
    const dropdown = deriveDropdownStyle(popupContext.theme)
    const style = deriveScrollbarStyle(popupContext.theme)
    const state = this._scrollbarController.state
    const visualThickness = state.dragging
      ? style.thumbPressedThickness
      : state.hovered
        ? style.thumbHoveredThickness
        : style.thumbThickness
    return resolveScrollbarGeometry({
      axis: 'vertical',
      trackRect: {
        x: list.x + list.w - style.gutterSize,
        y: list.y,
        width: style.gutterSize,
        height: list.h,
      },
      viewportSize: list.h,
      contentSize: this._options.getOperators().length * dropdown.itemHeight,
      scrollOffset: this._scrollOffset * dropdown.itemHeight,
      visualThickness,
      minThumbLength: style.minThumbLength,
      endInset: style.endInset,
    })
  }

  private indexAt(
    point: { x: number; y: number },
    popupContext: PopupContext,
    layout = this.resolveLayout(popupContext),
    list = this.listRect(popupContext, layout),
  ): number {
    const hasScrollbar = this._options.getOperators().length > layout.visibleRows
    const dropdown = deriveDropdownStyle(popupContext.theme)
    const scrollbar = deriveScrollbarStyle(popupContext.theme)
    const selectableWidth = Math.max(
      0,
      list.w - (hasScrollbar ? scrollbar.gutterSize + dropdown.padding : 0),
    )
    if (
      point.x < list.x ||
      point.x > list.x + selectableWidth ||
      point.y < list.y ||
      point.y > list.y + list.h
    ) {
      return -1
    }
    const itemHeight = dropdown.itemHeight
    const index = this._scrollOffset + Math.floor((point.y - list.y) / itemHeight)
    return index < this._options.getOperators().length ? index : -1
  }

  private selectIndex(index: number): void {
    const operator = this._options.getOperators()[index]
    if (!operator) return
    this._options.onSelect(operator)
    this.close()
  }

  private moveKeyboard(direction: 1 | -1): void {
    const count = this._options.getOperators().length
    if (count === 0) return
    this._keyboardIndex = (Math.max(0, this._keyboardIndex) + direction + count) % count
    this.ensureKeyboardVisible(this.popupContext)
    this._options.onRequestPaint()
  }

  private ensureKeyboardVisible(popupContext: PopupContext): void {
    if (this._keyboardIndex < 0) return
    const visibleRows = Math.max(1, this.resolveLayout(popupContext).visibleRows)
    if (this._keyboardIndex < this._scrollOffset) {
      this._scrollOffset = this._keyboardIndex
    } else if (this._keyboardIndex >= this._scrollOffset + visibleRows) {
      this._scrollOffset = this._keyboardIndex - visibleRows + 1
    }
    this._scrollOffset = Math.max(0, Math.min(this.maxScrollOffset(visibleRows), this._scrollOffset))
  }

  private maxScrollOffset(visibleRows: number): number {
    return Math.max(
      0,
      this._options.getOperators().length - Math.max(1, visibleRows),
    )
  }

}

export interface RectLike {
  x: number
  y: number
  w: number
  h: number
}

function operatorsForColumn(column: GridColumnDef): GridFilterOperator[] {
  if (column.type === 'number' || column.type === 'date' || column.type === 'time') {
    return ['equals', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'notEmpty']
  }
  if (gridColumnUsesRawFilterEquality(column)) {
    return ['empty', 'notEmpty']
  }
  return ['contains', 'equals', 'startsWith', 'endsWith', 'empty', 'notEmpty']
}

function defaultOperatorForColumn(column: GridColumnDef): GridFilterOperator {
  if (gridColumnUsesRawFilterEquality(column)) return 'empty'
  if (column.type === 'number' || column.type === 'date' || column.type === 'time') {
    return 'equals'
  }
  return 'contains'
}

function operatorLabel(operator: GridFilterOperator): string {
  if (operator === 'contains') return '包含'
  if (operator === 'equals') return '等于'
  if (operator === 'startsWith') return '开头是'
  if (operator === 'endsWith') return '结尾是'
  if (operator === 'gt') return '大于'
  if (operator === 'gte') return '大于等于'
  if (operator === 'lt') return '小于'
  if (operator === 'lte') return '小于等于'
  if (operator === 'between') return '介于'
  if (operator === 'empty') return '为空'
  return '不为空'
}

function placeholderForOperator(operator: GridFilterOperator): string {
  return operator === 'between' ? '起始值..结束值' : '输入筛选值...'
}
