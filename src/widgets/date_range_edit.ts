import {
  GET_POPUP_ANCHOR_RECT,
  resolvePopupAnchorRect,
  resolvePopupAnchorTarget,
  type PopupAnchor,
  type PopupAnchorTarget,
} from '../core/popup_anchor'
import { runCleanupSteps, type DisposeFn } from '../core/disposable'
import { FocusManager, FocusRegistration, type Focusable } from '../core/focus_manager'
import {
  PopupManager,
  clampXToPopupViewport,
  type Popup,
  type PopupContext,
} from '../core/popup_manager'
import { PopupRenderNode } from '../core/popup_render_surface'
import { PopupSurfaceShell } from '../core/popup_shell'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { constrainSize, RenderObject } from '../core/render_object'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { TriggerFieldInteraction } from './trigger_field_interaction'
import {
  type PointerEvent as PopupPointerEvent,
  type WheelPointerEvent,
} from '../gestures/hit_test'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { drawPopupPanel } from '../rendering/popup_painter'
import {
  deriveDatePickerStyle,
  derivePopupStyle,
  deriveTextInputStyle,
  resolveBgColor,
  type DatePickerStyleTokens,
  type PopupStyleTokens,
  type TextInputStyleTokens,
} from '../theme/component_styles'
import {
  calendarDaysInMonth,
  compareCalendarDates,
  formatISOCalendarDate,
  parseISOCalendarDate,
  shiftCalendarDays,
  shiftCalendarMonths,
  todayCalendarDate,
  type CalendarDate,
} from './calendar_date'
import {
  layoutFormFieldInlineContent,
  formFieldPaintContext,
  pointInFormFieldRect,
  type FormFieldStatus,
} from './form_field_shell'
import { paintTriggerValue } from './trigger_field_shell'
import { DateCalendarPanel } from './date_calendar_panel'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorBlurListener,
  type ValueEditorValueChangeListener,
} from './value_editor'

export interface DateRangeValue {
  start: string | null
  end: string | null
}

export interface DateRangeEditOptions extends RenderBoxOptions {
  value?: DateRangeValue
  placeholder?: string
  separator?: string
  onChange?: (value: DateRangeValue) => void
  disabled?: boolean
  readonly?: boolean
  status?: FormFieldStatus
  prefixText?: string
  suffixText?: string
  clearable?: boolean
}

export type DateRangeEditValueChangeReason = 'selection' | 'clear'

export interface DateRangeEditValueChangeDetail {
  readonly complete: boolean
}

type DateRangeFooterButton = 'today' | 'ok' | 'cancel'

export class DateRangePickerPopup extends PopupSurfaceShell implements Popup {
  private _anchor?: PopupAnchor
  private readonly _panels = [
    new DateCalendarPanel(() => this.requestPopupPaint()),
    new DateCalendarPanel(() => this.requestPopupPaint()),
  ] as const
  private _activePanel: 0 | 1 = 0
  private _hoveredFooter: DateRangeFooterButton | null = null
  private _onSelect?: (value: DateRangeValue) => boolean | void
  private _onClose?: () => void

  private get _dates(): [CalendarDate | null, CalendarDate | null] {
    return [this._panels[0].selected, this._panels[1].selected]
  }

  private set _dates(value: [CalendarDate | null, CalendarDate | null]) {
    this._panels[0].selected = value[0]
    this._panels[1].selected = value[1]
  }

  private get _views(): [
    { year: number; month: number },
    { year: number; month: number },
  ] {
    return [
      { year: this._panels[0].viewYear, month: this._panels[0].viewMonth },
      { year: this._panels[1].viewYear, month: this._panels[1].viewMonth },
    ]
  }

  private get _keyboardDates(): [CalendarDate, CalendarDate] {
    return [this._panels[0].focusedDate, this._panels[1].focusedDate]
  }

  constructor() {
    super()
    this.setPopupSurfaceRoot(new PopupRenderNode({
      paint: (_node, context, offset) => this._paintSurface(context, offset),
      onPointerDown: (_node, event) => this._handleSurfacePointerDown(event),
      onPointerMove: (_node, event) => this._handleSurfacePointerMove(event),
      onPointerLeave: () => this._clearHover(),
      onPointerCancel: () => this._clearHover(),
    }))
    this.setPopupSurfaceSync((root, popupContext) => {
      const layout = this._layout(popupContext)
      root.offset = { x: layout.panelX, y: layout.panelY }
      root.layout({
        minWidth: layout.panelW,
        maxWidth: layout.panelW,
        minHeight: layout.panelH,
        maxHeight: layout.panelH,
      }, false, { theme: popupContext.theme })
    })
  }

  open(options: {
    anchor: PopupAnchor
    value: DateRangeValue
    onSelect: (value: DateRangeValue) => boolean | void
    onClose: () => void
  }): void {
    if (this.popupOpen) this.close()
    const normalized = normalizeDateRangeValue(options.value)
    const first = parseISOCalendarDate(normalized.start)
    const second = parseISOCalendarDate(normalized.end)
    const today = todayCalendarDate()
    const firstBase = first ?? today
    const secondBase = second ?? shiftCalendarMonths(firstBase, 1)
    this._anchor = options.anchor
    this._panels[0].reset(first, firstBase)
    this._panels[1].reset(second, secondBase)
    this._activePanel = 0
    this._hoveredFooter = null
    this._onSelect = options.onSelect
    this._onClose = options.onClose
    this.resetPopupSurface()
    this.openPopup({ owner: resolvePopupAnchorTarget(options.anchor) })
  }

  syncValue(value: DateRangeValue): void {
    const normalized = normalizeDateRangeValue(value)
    const first = parseISOCalendarDate(normalized.start)
    const second = parseISOCalendarDate(normalized.end)
    const today = todayCalendarDate()
    const firstBase = first ?? today
    const secondBase = second ?? shiftCalendarMonths(firstBase, 1)
    this._panels[0].reset(first, firstBase)
    this._panels[1].reset(second, secondBase)
    if (this.visible) this.requestPopupPaint()
  }

  commitSelection(): boolean {
    if (!this.visible) return true
    const first = this._dates[0]
    const second = this._dates[1]
    if (!first || !second) {
      this.requestPopupPaint()
      return false
    }
    const normalized = normalizeDateRangeValue({
      start: formatISOCalendarDate(first),
      end: formatISOCalendarDate(second),
    })
    const outcome: { accepted: boolean | void } = { accepted: undefined }
    runCleanupSteps([
      () => { outcome.accepted = this._onSelect?.(normalized) },
      () => {
        if (outcome.accepted === false) this.requestPopupPaint()
        else this.close()
      },
    ])
    return outcome.accepted !== false
  }

  debugState(): {
    panelX: number
    panelY: number
    panelW: number
    panelH: number
    activePanel: 0 | 1
    dates: [CalendarDate | null, CalendarDate | null]
    views: [
      { year: number; month: number },
      { year: number; month: number },
    ]
    viewModes: [
      ReturnType<DateCalendarPanel['debugState']>['viewMode'],
      ReturnType<DateCalendarPanel['debugState']>['viewMode'],
    ]
    yearRangeStarts: [number, number]
    keyboardDates: [CalendarDate, CalendarDate]
  } {
    const layout = this._layout(PopupManager.instance.context)
    return {
      panelX: layout.panelX,
      panelY: layout.panelY,
      panelW: layout.panelW,
      panelH: layout.panelH,
      activePanel: this._activePanel,
      dates: [
        this._dates[0] ? { ...this._dates[0] } : null,
        this._dates[1] ? { ...this._dates[1] } : null,
      ],
      views: [
        { ...this._views[0] },
        { ...this._views[1] },
      ],
      viewModes: [
        this._panels[0].viewMode,
        this._panels[1].viewMode,
      ],
      yearRangeStarts: [
        this._panels[0].yearRangeStart,
        this._panels[1].yearRangeStart,
      ],
      keyboardDates: [
        { ...this._keyboardDates[0] },
        { ...this._keyboardDates[1] },
      ],
    }
  }

  onOutsidePointerDown(event: PopupPointerEvent): boolean {
    const anchor = resolvePopupAnchorRect(this._anchor)
    if (
      event.position.x < anchor.x ||
      event.position.x > anchor.x + anchor.w ||
      event.position.y < anchor.y ||
      event.position.y > anchor.y + anchor.h
    ) {
      return false
    }
    this.close()
    return true
  }

  onWheel(_event: WheelPointerEvent): boolean {
    return true
  }

  onEscape(event: KeyboardEvent): boolean {
    if (!this.visible) return false
    event.preventDefault()
    this.close()
    return true
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (!this.visible) return false
    if (
      event.key === 'Tab' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const targetPanel = event.shiftKey
        ? this._activePanel - 1
        : this._activePanel + 1
      if (targetPanel === 0 || targetPanel === 1) {
        event.preventDefault()
        this._activePanel = targetPanel
        this.requestPopupPaint()
        return true
      }
      this.close()
      return false
    }
    return this._panels[this._activePanel].handleKeyDown(event).handled
  }

  protected override onPopupClose(): void {
    super.onPopupClose()
    this._onClose?.()
  }

  dispose(): void {
    this.close()
    this.disposePopupSurface()
  }

  private _handleSurfacePointerDown(
    event: PopupPointerEvent,
    popupContext: PopupContext = PopupManager.instance.context,
  ): void {
    const layout = this._layout(popupContext)
    const footer = this._footerButtonAt(event.position, layout)
    if (footer === 'today') {
      const today = todayCalendarDate()
      this._panels[0].syncSelected(today)
      this._panels[1].syncSelected(today)
      return
    }
    if (footer === 'ok') {
      this.commitSelection()
      return
    }
    if (footer === 'cancel') {
      this.close()
      return
    }
    const panel = this._panelAt(event.position, layout)
    if (panel === null) return
    const activePanelChanged = this._activePanel !== panel
    this._activePanel = panel
    this._panels[panel].handlePointerDown(
      event.position,
      this._panelRect(panel, layout),
      layout.style,
    )
    if (activePanelChanged) this.requestPopupPaint()
  }

  private _handleSurfacePointerMove(
    event: PopupPointerEvent,
    popupContext: PopupContext = PopupManager.instance.context,
  ): void {
    const layout = this._layout(popupContext)
    const footer = this._footerButtonAt(event.position, layout)
    let changed = footer !== this._hoveredFooter
    for (const panel of [0, 1] as const) {
      if (this._panels[panel].handlePointerMove(
        event.position,
        this._panelRect(panel, layout),
        layout.style,
      )) changed = true
    }
    if (!changed) return
    this._hoveredFooter = footer
    this.requestPopupPaint()
  }

  private _clearHover(): void {
    const firstChanged = this._panels[0].clearHover()
    const secondChanged = this._panels[1].clearHover()
    const changed = firstChanged || secondChanged || this._hoveredFooter !== null
    this._hoveredFooter = null
    if (changed) this.requestPopupPaint()
  }

  private _selectDate(panel: 0 | 1, date: CalendarDate): void {
    if (!isSupportedCalendarDate(date)) return
    this._panels[panel].syncSelected(date)
  }

  private _moveKeyboardDate(panel: 0 | 1, delta: number): void {
    const next = shiftCalendarDays(this._keyboardDates[panel], delta)
    this._panels[panel].focusedDate = next
    this._showDate(panel, next)
  }

  private _showDate(panel: 0 | 1, date: CalendarDate): void {
    if (!isSupportedCalendarDate(date)) return
    this._panels[panel].syncView(date.year, date.month)
  }

  private _moveViewMonth(panel: 0 | 1, delta: -1 | 1): void {
    const view = this._views[panel]
    const next = shiftCalendarMonths({
      year: view.year,
      month: view.month,
      day: 1,
    }, delta)
    this._panels[panel].focusedDate = {
      year: next.year,
      month: next.month,
      day: Math.min(
        this._keyboardDates[panel].day,
        calendarDaysInMonth(next.year, next.month),
      ),
    }
    this._panels[panel].syncView(next.year, next.month)
  }

  private _layout(popupContext: PopupContext): {
    style: DatePickerStyleTokens
    popupStyle: PopupStyleTokens
    panelX: number
    panelY: number
    panelW: number
    panelH: number
    calendarWidth: number
    calendarPanelWidth: number
    calendarHeight: number
    calendarGap: number
    cellSize: number
    headerHeight: number
    statusHeight: number
    footerHeight: number
  } {
    const style = deriveDatePickerStyle(popupContext.theme)
    const popupStyle = derivePopupStyle(popupContext.theme)
    const cellSize = style.cellSize
    const headerHeight = style.headerHeight
    const statusHeight = cellSize
    const footerHeight = style.footerHeight
    const calendarWidth = cellSize * 7
    const calendarPanelWidth = DateCalendarPanel.minimumWidth(style)
    const calendarHeight = DateCalendarPanel.height(style)
    const calendarGap = Math.max(8, style.padding)
    const panelW = calendarPanelWidth * 2 + calendarGap
    const panelH = calendarHeight + statusHeight + footerHeight
    const anchor = resolvePopupAnchorRect(this._anchor)
    const panelX = clampXToPopupViewport(anchor.x, panelW, popupContext, 4)
    let panelY = anchor.y + anchor.h + 4
    const viewportBottom = (popupContext.viewport.y ?? 0) + popupContext.viewport.height
    if (panelY + panelH > viewportBottom - 4) panelY = anchor.y - panelH - 4
    panelY = Math.max((popupContext.viewport.y ?? 0) + 4, panelY)
    return {
      style,
      popupStyle,
      panelX,
      panelY,
      panelW,
      panelH,
      calendarWidth,
      calendarPanelWidth,
      calendarHeight,
      calendarGap,
      cellSize,
      headerHeight,
      statusHeight,
      footerHeight,
    }
  }

  private _panelRect(
    panel: 0 | 1,
    layout: ReturnType<DateRangePickerPopup['_layout']>,
  ) {
    return {
      x: layout.panelX +
        panel * (layout.calendarPanelWidth + layout.calendarGap),
      y: layout.panelY,
      width: layout.calendarPanelWidth,
    }
  }

  private _panelAt(
    point: Offset,
    layout: ReturnType<DateRangePickerPopup['_layout']>,
  ): 0 | 1 | null {
    for (const panel of [0, 1] as const) {
      const rect = this._panelRect(panel, layout)
      if (
        point.x >= rect.x &&
        point.x <= rect.x + rect.width &&
        point.y >= rect.y &&
        point.y <= rect.y + layout.calendarHeight
      ) return panel
    }
    return null
  }

  private _calendarX(
    panel: 0 | 1,
    layout: ReturnType<DateRangePickerPopup['_layout']>,
  ): number {
    return this._panelRect(panel, layout).x + layout.style.padding
  }

  private _footerButtonAt(
    point: Offset,
    layout: ReturnType<DateRangePickerPopup['_layout']>,
  ): DateRangeFooterButton | null {
    const top = layout.panelY + layout.panelH - layout.footerHeight
    const left = layout.panelX + layout.style.padding
    const width = layout.panelW - layout.style.padding * 2
    if (
      point.x < left ||
      point.x > left + width ||
      point.y < top ||
      point.y > top + layout.footerHeight
    ) {
      return null
    }
    const index = Math.min(2, Math.floor((point.x - left) / (width / 3)))
    return index === 0 ? 'today' : index === 1 ? 'ok' : 'cancel'
  }

  private _paintSurface(context: PaintContext, offset: Offset): void {
    const layout = this._layout(PopupManager.instance.context)
    const dl = new DrawList(context)
    const style = layout.style
    const x = offset.x
    const y = offset.y
    const width = layout.panelW
    drawPopupPanel(dl, x, y, width, layout.panelH, layout.popupStyle)

    const firstDate = this._dates[0]
    const secondDate = this._dates[1]
    const rangeStart = firstDate && secondDate
      ? compareCalendarDates(firstDate, secondDate) <= 0 ? firstDate : secondDate
      : null
    const rangeEnd = firstDate && secondDate
      ? compareCalendarDates(firstDate, secondDate) <= 0 ? secondDate : firstDate
      : null
    for (const panel of [0, 1] as const) {
      this._panels[panel].paint(
        context,
        dl,
        this._panelRect(panel, layout),
        style,
        layout.popupStyle,
        {
          active: panel === this._activePanel,
          rangeStart,
          rangeEnd,
        },
      )
    }

    const separatorX = x + layout.calendarPanelWidth + layout.calendarGap / 2
    dl.line(
      separatorX,
      y + style.padding,
      separatorX,
      y + layout.calendarHeight - style.padding,
      style.separator,
      1,
    )

    const statusY = y + layout.calendarHeight
    dl.line(
      x + style.padding,
      statusY,
      x + width - style.padding,
      statusY,
      style.separator,
      1,
    )
    const normalized = firstDate && secondDate
      ? normalizeDateRangeValue({
          start: formatISOCalendarDate(firstDate),
          end: formatISOCalendarDate(secondDate),
        })
      : null
    const statusText = normalized
      ? `保存为 ${normalized.start}  ~  ${normalized.end}`
      : firstDate || secondDate
        ? `已选择 ${formatISOCalendarDate(firstDate ?? secondDate!)}，请选择另一个日期`
        : '请选择两个日期'
    dl.fillText(
      statusText,
      x + width / 2,
      statusY + layout.statusHeight / 2,
      normalized ? style.text : style.accentText,
      style.weekLabelFontSize,
      style.fontFamily,
      'center',
      'middle',
    )

    const footerY = y + layout.panelH - layout.footerHeight
    dl.line(
      x + style.padding,
      footerY,
      x + width - style.padding,
      footerY,
      style.separator,
      1,
    )
    const buttonWidth = (width - style.padding * 2) / 3
    const buttons: Array<{ key: DateRangeFooterButton; label: string }> = [
      { key: 'today', label: '今天' },
      { key: 'ok', label: '确定' },
      { key: 'cancel', label: '取消' },
    ]
    for (let index = 0; index < buttons.length; index++) {
      const button = buttons[index]!
      const buttonX = x + style.padding + index * buttonWidth
      const enabled = button.key !== 'ok' || !!(this._dates[0] && this._dates[1])
      if (enabled && this._hoveredFooter === button.key) {
        dl.fillRect(
          buttonX + 2,
          footerY + style.padding / 2,
          buttonWidth - 4,
          layout.footerHeight - style.padding,
          resolveBgColor(style.footerButtonBg, 'hovered'),
          layout.popupStyle.borderRadius,
        )
      }
      dl.fillText(
        button.label,
        buttonX + buttonWidth / 2,
        footerY + layout.footerHeight / 2,
        button.key === 'ok'
          ? enabled ? style.accentText : style.textDisabled
          : button.key === 'cancel' ? style.textDisabled : style.text,
        style.fontSize,
        style.fontFamily,
        'center',
        'middle',
      )
    }
  }

}

export class RenderDateRangeEdit extends RenderBox implements
  InteractiveRenderObject,
  Focusable,
  GestureArenaMember,
  ValueEditor<
    DateRangeValue,
    DateRangeEditValueChangeReason,
    DateRangeEditValueChangeDetail
  > {
  static override debugTypeName = 'RenderDateRangeEdit'

  private _value: DateRangeValue
  private _disabled: boolean
  private _readonly: boolean
  private _status: FormFieldStatus
  private _prefixText: string
  private _suffixText: string
  private _clearable: boolean
  private _focused = false
  private readonly _focusRegistration = new FocusRegistration(this, () => !this.disabled && !this.readonly)
  private readonly _valueEditorEvents = new ValueEditorEventEmitter<
    DateRangeValue,
    DateRangeEditValueChangeReason,
    DateRangeEditValueChangeDetail
  >()
  private readonly _trigger = new TriggerFieldInteraction({
    enabled: () => !this.disabled && !this.readonly,
    hit: point => this._hitField(point),
    hitClear: point => this._pointerActionAt(point) === 'clear',
    focus: () => FocusManager.instance.setFocus(this),
    toggle: () => this._togglePopup(),
    visible: () => this._popup.visible,
    close: () => this._popup.close(),
    clear: () => this._clearValue(),
    invalidate: () => this.markNeedsPaint(),
  })
  private get _pressedPointerAction() { return this._trigger.action }
  private readonly _popup = new DateRangePickerPopup()

  placeholder: string
  separator: string
  onChange?: (value: DateRangeValue) => void

  constructor(options: DateRangeEditOptions = {}) {
    super(options)
    this._value = normalizeDateRangeValue(options.value)
    this.placeholder = options.placeholder ?? '选择日期范围'
    this.separator = options.separator ?? ' ~ '
    this.onChange = options.onChange
    this._disabled = options.disabled ?? false
    this._readonly = options.readonly ?? false
    this._status = options.status ?? 'default'
    this._prefixText = options.prefixText ?? ''
    this._suffixText = options.suffixText ?? ''
    this._clearable = options.clearable ?? false
    this._focusRegistration.refresh()
  }

  get value(): DateRangeValue {
    return { ...this._value }
  }

  set value(value: DateRangeValue) {
    const normalized = normalizeDateRangeValue(value)
    if (sameDateRangeValue(normalized, this._value)) return
    this._value = normalized
    if (this._popup.visible) this._popup.syncValue(normalized)
    this.markNeedsPaint()
  }

  getValue(): DateRangeValue {
    return this.value
  }

  setValue(value: DateRangeValue): void {
    const normalized = normalizeDateRangeValue(value)
    if (sameDateRangeValue(normalized, this._value)) return
    this.cancelEdit()
    this.value = normalized
  }

  subscribeValueChange(
    listener: ValueEditorValueChangeListener<
      DateRangeValue,
      DateRangeEditValueChangeReason,
      DateRangeEditValueChangeDetail
    >,
  ): DisposeFn {
    return this._valueEditorEvents.subscribeValueChange(listener)
  }

  subscribeBlur(listener: ValueEditorBlurListener): DisposeFn {
    return this._valueEditorEvents.subscribeBlur(listener)
  }

  get disabled(): boolean { return this._disabled }
  set disabled(disabled: boolean) {
    if (disabled === this._disabled) return
    this._disabled = disabled
    if (disabled) {
      runCleanupSteps([
        () => {
          this._trigger.hover.hovered = false
          this._trigger.cancel()
        },
        () => this._endLogicalFocusSession(),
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
    if (readonly === this._readonly) return
    this._readonly = readonly
    if (readonly) {
      runCleanupSteps([
        () => {
          this._trigger.hover.hovered = false
          this._trigger.cancel()
        },
        () => this._endLogicalFocusSession(),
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
    if (status === this._status) return
    this._status = status
    this.markNeedsPaint()
  }

  get prefixText(): string { return this._prefixText }
  set prefixText(prefixText: string) {
    if (prefixText === this._prefixText) return
    this._prefixText = prefixText
    this.markNeedsPaint()
  }

  get suffixText(): string { return this._suffixText }
  set suffixText(suffixText: string) {
    if (suffixText === this._suffixText) return
    this._suffixText = suffixText
    this.markNeedsPaint()
  }

  get clearable(): boolean { return this._clearable }
  set clearable(clearable: boolean) {
    if (clearable === this._clearable) return
    this._clearable = clearable
    if (!clearable && this._pressedPointerAction === 'clear') {
      this._trigger.cancel()
    }
    this.markNeedsPaint()
  }

  get isFocused(): boolean {
    return this._focused || this._popup.visible
  }

  focusIn(): void {
    if (this.disabled || this.readonly || this._focused) return
    this._focused = true
    this.markNeedsPaint()
  }

  focusOut(): void {
    if (!this._focused) return
    const movingIntoOwnedPopup = this._popup.visible
    this._focused = false
    this.markNeedsPaint()
    if (!movingIntoOwnedPopup) this._valueEditorEvents.emitBlur()
  }

  private _endLogicalFocusSession(): void {
    const wasFocused = this.isFocused
    runCleanupSteps([
      () => this._popup.close(),
      () => {
        this._focused = false
        this.markNeedsPaint()
      },
      () => { if (wasFocused) this._valueEditorEvents.emitBlur() },
    ])
  }

  requestFocus(): void {
    if (this.disabled || this.readonly || typeof window === 'undefined') return
    FocusManager.instance.setFocus(this)
  }

  blur(): void {
    if (typeof window === 'undefined') {
      this.focusOut()
      return
    }
    this.cancelEdit()
    FocusManager.instance.clearFocusOf(this)
  }

  commitEdit(): boolean {
    return this._popup.commitSelection()
  }

  cancelEdit(): void {
    this._popup.close()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    return this._trigger.keyDown(event)
  }

  [GET_POPUP_ANCHOR_RECT](): { x: number; y: number; width: number; height: number } {
    const offset = this.globalOffset
    return {
      x: offset.x,
      y: offset.y,
      width: this.size.width,
      height: this.size.height,
    }
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = deriveTextInputStyle(context.theme)
    this.size = constrainSize(constraints, {
      width: constraints.maxWidth === Infinity ? 260 : constraints.maxWidth,
      height: style.height,
    })
  }

  override getMinLayoutWidthHint(): number | undefined {
    return 260
  }

  performPaint(context: PaintContext, offset: Offset): void {
    context = formFieldPaintContext(context, this.themeForLayoutMetrics(context.theme))
    paintTriggerValue(context, offset, {
      width: this.size.width, height: this.size.height,
      icon: 'calendar',
      text: this._displayText(), placeholder: this.placeholder,
      isFocused: this.isFocused, hovered: this._trigger.hover.hovered,
      disabled: this.disabled, readonly: this.readonly, status: this.status,
      prefixText: this.prefixText, suffixText: this.suffixText,
      showClearButton: this._showClearButton(), expanded: this._popup.visible,
    })
  }

  onPointerDown(event: PointerEvent): void {
    this._trigger.down(event, this)
  }

  onPointerMove(event: PointerEvent): void {
    this._trigger.hover.move(event)
  }

  onPointerUp(event: PointerEvent): void {
    this._trigger.up(event)
  }

  onPointerCancel(event: PointerEvent): void {
    this._trigger.hover.leave(event)
  }

  onPointerLeave(event: PointerEvent): void {
    this._trigger.hover.leave(event)
  }

  acceptGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._trigger.accept(pointerId, pointerType)
  }

  rejectGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._trigger.reject(pointerId, pointerType)
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  dispose(): void {
    this._trigger.dispose(
      () => this._focusRegistration.release(),
      () => this._popup.dispose(),
      () => this._valueEditorEvents.dispose(),
      () => super.dispose(),
    )
  }

  debugState(): {
    value: DateRangeValue
    popupVisible: boolean
    popup: ReturnType<DateRangePickerPopup['debugState']> | null
  } {
    return {
      value: this.value,
      popupVisible: this._popup.visible,
      popup: this._popup.visible ? this._popup.debugState() : null,
    }
  }

  private _togglePopup(): void {
    if (this._popup.visible) {
      this._popup.close()
      this.markNeedsPaint()
      return
    }
    this._popup.open({
      anchor: this as PopupAnchorTarget,
      value: this._value,
      onSelect: value => {
        this._setValue(value, 'selection', {
          complete: value.start !== null && value.end !== null,
        })
        return true
      },
      onClose: () => this.markNeedsPaint(),
    })
    this.markNeedsPaint()
  }

  private _pointerActionAt(position: Offset): 'clear' | null {
    if (!this._hitField(position)) return null
    return pointInFormFieldRect(this._fieldLayout().clearRect, position)
      ? 'clear'
      : null
  }

  private _setValue(
    value: DateRangeValue,
    reason?: DateRangeEditValueChangeReason,
    detail?: DateRangeEditValueChangeDetail,
  ): void {
    const normalized = normalizeDateRangeValue(value)
    const previousValue = { ...this._value }
    const changed = !sameDateRangeValue(normalized, previousValue)
    this._value = normalized
    if (changed && reason) {
      const nextValue = { ...normalized }
      runCleanupSteps([
        () => this.onChange?.({ ...nextValue }),
        () => this._valueEditorEvents.emitValueChange({
          value: { ...nextValue },
          previousValue,
          reason,
          detail,
        }),
      ])
    }
    this.markNeedsPaint()
  }

  private _clearValue(): void {
    if (!this._showClearButton()) return
    this._popup.close()
    this._setValue(
      { start: null, end: null },
      'clear',
      { complete: false },
    )
  }

  private _displayText(): string {
    if (!this._value.start) return ''
    return this._value.end
      ? `${this._value.start}${this.separator}${this._value.end}`
      : `${this._value.start}${this.separator}`
  }

  private _fieldLayout() {
    const style = this._inputStyle()
    return layoutFormFieldInlineContent(
      style,
      this.globalOffset,
      this.size.width,
      this.size.height,
      {
        leadingIcon: 'calendar',
        prefixText: this.prefixText,
        suffixText: this.suffixText,
        showClearButton: this._showClearButton(),
        reserveTrailingWidth: style.fontSize,
      },
    )
  }

  private _showClearButton(): boolean {
    return this.clearable &&
      !this.disabled &&
      !this.readonly &&
      (this._value.start !== null || this._value.end !== null)
  }

  private _inputStyle(): TextInputStyleTokens {
    return deriveTextInputStyle(this.themeForLayoutMetrics())
  }

  private _hitField(position: Offset): boolean {
    const offset = this.globalOffset
    return position.x >= offset.x &&
      position.x <= offset.x + this.size.width &&
      position.y >= offset.y &&
      position.y <= offset.y + this.size.height
  }

}

export function normalizeDateRangeValue(
  value: DateRangeValue | null | undefined,
): DateRangeValue {
  let start = parseISOCalendarDate(value?.start ?? null)
  let end = parseISOCalendarDate(value?.end ?? null)
  if (!start) end = null
  if (start && end && compareCalendarDates(start, end) > 0) {
    const previousStart = start
    start = end
    end = previousStart
  }
  return {
    start: start ? formatISOCalendarDate(start) : null,
    end: end ? formatISOCalendarDate(end) : null,
  }
}

function sameDateRangeValue(left: DateRangeValue, right: DateRangeValue): boolean {
  return left.start === right.start && left.end === right.end
}

function isSupportedCalendarDate(date: CalendarDate): boolean {
  return date.year >= 1 &&
    date.year <= 9_999 &&
    date.month >= 1 &&
    date.month <= 12 &&
    date.day >= 1 &&
    date.day <= calendarDaysInMonth(date.year, date.month)
}
