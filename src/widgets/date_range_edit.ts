import { isCommandShortcut, isImeCompositionKey } from '../core/keyboard_event'
import { deriveComponentPolicy } from '../theme/component_policy'
import { pickerFooterIndex, pickerMetrics, placePicker, paintPickerEndpoints, pickerEndpoint } from './picker_layout'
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
import { drawPopupPanel, paintPickerFooterButtons } from '../rendering/popup_painter'
import {
  derivePopupStyle,
  deriveTextInputStyle,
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
import { paintTriggerValue, triggerPaintBounds } from './trigger_field_shell'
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
  /** Independent panes retain the traditional one-endpoint-per-calendar interaction. */
  monthLayout?: 'independent' | 'consecutive'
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
  private _linked = false
  private _single = false
  private _endpoint: 0 | 1 = 0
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
      if (this._linked && this._single !== layout.single) {
        this._single = layout.single
        // Resizing changes presentation only. Keep the focused date and drill-down level.
        if (!layout.single) this._alignMonths(this._activePanel)
        this._clearHover()
      }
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
    monthLayout?: DateRangeEditOptions['monthLayout']
    value: DateRangeValue
    onSelect: (value: DateRangeValue) => boolean | void
    onClose: () => void
  }): void {
    if (this.popupOpen) this.close()
    this._anchor = options.anchor
    this._activePanel = this._endpoint = 0
    this._linked = (options.monthLayout ?? deriveComponentPolicy(this.popupContext.theme).calendarMonths) === 'consecutive'
    this._single = this._layout(this.popupContext).single
    this.syncValue(options.value)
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
    if (this._linked && !this._single) this._alignMonths(this._activePanel)
    if (this.visible) this.requestPopupPaint()
  }

  private _alignMonths(source: 0 | 1): void {
    const current = this._panels[source]
    if (current.viewMode !== 'day') return
    const base = { year: current.viewYear, month: current.viewMonth, day: 1 }
    const next = shiftCalendarMonths(base, source ? -1 : 1)
    const other = this._panels[source ? 0 : 1]
    const atLimit = base.year === next.year && base.month === next.month
    const cursor = current.focusedDate
    if (atLimit) {
      const previous = shiftCalendarMonths(base, source ? 1 : -1)
      current.syncView(previous.year, previous.month)
    }
    if (other.viewYear !== next.year || other.viewMonth !== next.month || other.viewMode !== 'day') {
      other.syncView(next.year, next.month)
    }
    if (atLimit) {
      // The requested month belongs in the opposite pane at the supported limits.
      other.focusedDate = cursor
      this._activePanel = source ? 0 : 1
    }
  }

  private _activateEndpoint(index: 0 | 1): void {
    this._endpoint = this._activePanel = index
    const date = this._panels[index].selected
    if (this._linked && date) {
      const visible = this._panels.findIndex(p => p.viewYear === date.year && p.viewMonth === date.month)
      if (!this._single && (visible === 0 || visible === 1)) this._activePanel = visible
      const panel = this._panels[this._activePanel]
      panel.focusedDate = date
      panel.syncView(date.year, date.month)
    }
    if (this._linked && !this._single) this._alignMonths(this._activePanel)
    this._clearHover()
    this.requestPopupPaint()
  }

  private _afterCalendarAction(panel: 0 | 1, previous: CalendarDate | null,
    date: CalendarDate | null | undefined, input: 'pointer' | 'keyboard'): void {
    const single = this._single
    if (this._linked && date) {
      if (panel !== this._endpoint) {
        this._panels[panel].selected = previous
        this._panels[this._endpoint].selected = date
      }
      // Keyboard users move between endpoints with Tab, including after Enter.
      if (input === 'pointer' && this._endpoint === 0) {
        this._endpoint = 1
        if (single) {
          this._activePanel = 1
          const end = this._panels[1]
          end.syncSelected(end.selected, { fallback: date })
        }
      }
    }
    if (this._linked && !single) this._alignMonths(panel)
    this.requestPopupPaint()
  }

  commitSelection(): boolean {
    if (!this.visible) return true
    const [first, second] = this._dates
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
    if (!this.visible || isImeCompositionKey(event)) return false
    if (isCommandShortcut(event, 'enter')) {
      event.preventDefault()
      this.commitSelection()
      return true
    }
    if (
      event.key === 'Tab' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const targetPanel = event.shiftKey
        ? this._endpoint - 1
        : this._endpoint + 1
      if (targetPanel === 0 || targetPanel === 1) {
        event.preventDefault()
        this._activateEndpoint(targetPanel)
        return true
      }
      this.close()
      return false
    }
    const panel = this._panels[this._activePanel]
    const previous = panel.selected
    const result = panel.handleKeyDown(event)
    if (result.handled) this._afterCalendarAction(this._activePanel, previous, result.activatedDate, 'keyboard')
    return result.handled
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
    const endpoint = pickerEndpoint(event.position, layout)
    if (endpoint !== null) {
      this._activateEndpoint(endpoint)
      return
    }
    const footer = this._footerButtonAt(event.position, layout)
    if (footer === 'today') {
      const today = todayCalendarDate()
      this._panels[0].syncSelected(today)
      this._panels[1].syncSelected(today)
      if (this._linked && !layout.single) this._alignMonths(0)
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
    const previous = this._panels[panel].selected
    if (!this._linked) this._endpoint = panel
    this._activePanel = panel
    const date = this._panels[panel].handlePointerDown(
      event.position,
      this._panelRect(panel, layout),
      layout.style,
    )
    this._afterCalendarAction(panel, previous, date, 'pointer')
  }

  private _handleSurfacePointerMove(
    event: PopupPointerEvent,
    popupContext: PopupContext = PopupManager.instance.context,
  ): void {
    const layout = this._layout(popupContext)
    const footer = this._footerButtonAt(event.position, layout)
    let changed = footer !== this._hoveredFooter
    for (const panel of [0, 1] as const) {
      if (layout.single && panel !== this._activePanel) continue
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
    single: boolean
    header: number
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
    const { style, paneWidth, header, single } = pickerMetrics(popupContext, 'dates')
    const popupStyle = derivePopupStyle(popupContext.theme)
    const cellSize = style.cellSize
    const headerHeight = style.headerHeight
    const statusHeight = cellSize
    const footerHeight = style.footerHeight
    const calendarWidth = paneWidth - 2 * style.padding
    const calendarPanelWidth = paneWidth
    const calendarHeight = DateCalendarPanel.height(style)
    const calendarGap = Math.max(8, style.padding)
    const panelW = single ? calendarPanelWidth : calendarPanelWidth * 2 + calendarGap
    const panelH = header + calendarHeight + statusHeight + footerHeight
    const anchor = resolvePopupAnchorRect(this._anchor)
    const { panelX, panelY } = placePicker(popupContext, anchor, panelW, panelH)
    return {
      single, header,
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
        (layout.single ? 0 : panel) * (layout.calendarPanelWidth + layout.calendarGap),
      y: layout.panelY + layout.header,
      width: layout.calendarPanelWidth,
    }
  }

  private _panelAt(
    point: Offset,
    layout: ReturnType<DateRangePickerPopup['_layout']>,
  ): 0 | 1 | null {
    for (const panel of [0, 1] as const) {
      if (layout.single && panel !== this._activePanel) continue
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

  private _footerButtonAt(
    point: Offset,
    layout: ReturnType<DateRangePickerPopup['_layout']>,
  ): DateRangeFooterButton | null {
    const index = pickerFooterIndex(point, layout, 3)
    if (index < 0) return null
    return index === 0 ? 'today' : index === 1 ? 'ok' : 'cancel'
  }

  private _paintSurface(context: PaintContext, offset: Offset): void {
    const layout = this._layout(PopupManager.instance.context)
    const dl = new DrawList(context)
    const style = layout.style
    const x = offset.x
    const y = offset.y + layout.header
    const width = layout.panelW
    drawPopupPanel(dl, x, offset.y, width, layout.panelH, layout.popupStyle)

    const [firstDate, secondDate] = this._dates
    const start = firstDate && formatISOCalendarDate(firstDate)
    const end = secondDate && formatISOCalendarDate(secondDate)
    paintPickerEndpoints(dl, context, offset, layout, this._endpoint, start ?? '', end ?? '')
    const reverse = firstDate && secondDate && compareCalendarDates(firstDate, secondDate) > 0
    const rangeStart = reverse ? secondDate : firstDate
    const rangeEnd = reverse ? firstDate : secondDate
    for (const panel of [0, 1] as const) {
      if (layout.single && panel !== this._activePanel) continue
      this._panels[panel].paint(
        context,
        dl,
        { x: x + (layout.single ? 0 : panel) * (layout.calendarPanelWidth + layout.calendarGap), y, width: layout.calendarPanelWidth },
        style,
        layout.popupStyle,
        {
          active: panel === this._activePanel,
          rangeStart: rangeStart ?? rangeEnd,
          rangeEnd: rangeEnd ?? rangeStart,
        },
      )
    }

    const separatorX = x + layout.calendarPanelWidth + layout.calendarGap / 2
    if (!layout.single) dl.line(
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
    const statusText = start && end
      ? reverse ? '确认时将按日期先后排序' : '共 ' + (1 + Math.round((Date.parse(end) - Date.parse(start)) / 86400000)) + ' 天（含首尾）'
      : firstDate || secondDate ? '请选择另一个日期' : '请选择两个日期'
    dl.fillText(
      statusText,
      x + width / 2,
      statusY + layout.statusHeight / 2,
      start && end ? style.text : style.accentText,
      style.weekLabelFontSize,
      style.fontFamily,
      'center',
      'middle',
    )

    const footerY = offset.y + layout.panelH - layout.footerHeight
    paintPickerFooterButtons<DateRangeFooterButton>(
      dl,
      context.theme,
      { x, y: footerY, width, height: layout.footerHeight },
      {
        padding: style.padding,
        separator: style.separator,
        footerButtonBg: style.footerButtonBg,
        borderRadius: layout.popupStyle.borderRadius,
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
        text: style.text,
        textDisabled: style.textDisabled,
        hoveredKey: this._hoveredFooter,
        buttons: [
          { key: 'today', label: '今天' },
          { key: 'ok', label: '确定', enabled: !!(start && end) },
          { key: 'cancel', label: '取消' },
        ],
      },
    )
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
  override get paintBounds() { return triggerPaintBounds(super.paintBounds, this.currentTheme) }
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
  private readonly _monthLayout: DateRangeEditOptions['monthLayout']

  placeholder: string
  separator: string
  onChange?: (value: DateRangeValue) => void

  constructor(options: DateRangeEditOptions = {}) {
    super(options)
    this._monthLayout = options.monthLayout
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
      monthLayout: this._monthLayout,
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
