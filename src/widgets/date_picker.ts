import { paintActiveSegment, paintPickerSlot } from './picker_selection'
import { pickerFooterIndex, pickerMetrics, placePicker } from './picker_layout'
import { isImeCompositionKey } from '../core/keyboard_event'
// DatePicker: 日期(时间)选择组件
// 架构：
//   RenderDatePicker — 分段输入框，点击日期段打开日历 popup，点击时间段直接键盘输入
//   DatePickerPopup  — 日历弹出层（年/月/日视图），可按需显示时间选择

import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import type { ResolvedTheme } from '../theme/theme'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { constrainSize, RenderObject } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton, type PointerEvent as PopupPointerEvent, type WheelPointerEvent } from '../gestures/hit_test'
import { type Popup, type PopupContext } from '../core/popup_manager'
import { PopupRenderNode } from '../core/popup_render_surface'
import { PopupSurfaceShell } from '../core/popup_shell'
import {
  GET_POPUP_ANCHOR_RECT,
  type PopupAnchor,
  type PopupAnchorTarget,
  resolvePopupAnchorTarget,
  resolvePopupAnchorRect,
} from '../core/popup_anchor'
import { FocusManager, FocusRegistration, type Focusable } from '../core/focus_manager'
import { runCleanupSteps, type DisposeFn } from '../core/disposable'
import {
  derivePopupStyle,
  deriveTextInputStyle,
  resolveBgColor,
  type DatePickerStyleTokens,
  type PopupStyleTokens,
  type TextInputStyleTokens,
} from '../theme/component_styles'
import { drawPopupPanel, paintPickerFooterButtons } from '../rendering/popup_painter'
import {
  layoutFormFieldInlineContent,
  formFieldPaintContext,
  pointInField,
  pointInFormFieldRect,
  type FormFieldStatus,
} from './form_field_shell'
import { resolveFormFieldPlaceholderColor, resolveFormFieldTextColor } from './form_field_shell'
import { paintTriggerFieldShell, triggerPaintBounds } from './trigger_field_shell'
import {
  calendarDaysInMonth as daysInMonth,
  formatISOCalendarDate as toISO,
  parseISODatePrefix as parseISO,
  shiftCalendarDays as shiftDays,
  shiftCalendarMonths as shiftMonths,
  todayCalendarDate as today,
  type CalendarDate,
} from './calendar_date'
import {
  extractTimeValue,
  formatTimeValue,
  normalizeTimeParts,
  type TimeParts,
  type TimePrecision,
} from './time_value'
import {
  DateCalendarPanel,
  type DateCalendarViewMode,
} from './date_calendar_panel'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorBlurListener,
  type ValueEditorValueChangeListener,
} from './value_editor'

// ISO 日期字符串 'YYYY-MM-DD' 或 'YYYY-MM-DDTHH:mm:ss'
export type ISODate = string

export interface CalendarTime extends TimeParts {}
export type CalendarTimePrecision = TimePrecision

function currentTime(d = new Date()): CalendarTime {
  return { hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() }
}

function normalizeTime(time: CalendarTime | null | undefined): CalendarTime {
  return normalizeTimeParts(time ?? currentTime())
}


type ViewMode = DateCalendarViewMode
type PopupDateSegment = 'year' | 'month' | 'day'
type PopupTimeSegment = 'hour' | 'minute' | 'second'
type PopupSegment = PopupDateSegment | PopupTimeSegment

function isPopupTimeSegment(segment: PopupSegment | null): segment is PopupTimeSegment {
  return segment === 'hour' || segment === 'minute' || segment === 'second'
}

// ---- DatePickerPopup（日历，可选时间）----

export class DatePickerPopup extends PopupSurfaceShell implements Popup {
  private _anchor?: PopupAnchor
  private readonly _calendar = new DateCalendarPanel(
    () => this.requestPopupPaint(),
  )
  private _hoveredFooter: 'today' | 'clear' | 'ok' | 'cancel' | null = null
  private _showTime = false
  private _timePrecision: CalendarTimePrecision = 'second'
  private _selectedTime: CalendarTime = currentTime()
  private _activeSegment: PopupSegment | null = null
  private _segmentInputBuffer = ''
  private _segmentInputFresh = true
  private _hoveredSegment: PopupSegment | null = null
  private _onSelect?: (date: CalendarDate, time?: CalendarTime) => boolean | void
  private _onClear?: () => boolean | void
  private _onTab?: (direction: 1 | -1) => void
  private _onClose?: () => void
  private _clearable = false
  private _session = 0

  private get _viewYear(): number { return this._calendar.viewYear }
  private set _viewYear(value: number) { this._calendar.viewYear = value }
  private get _viewMonth(): number { return this._calendar.viewMonth }
  private set _viewMonth(value: number) { this._calendar.viewMonth = value }
  private get _viewMode(): ViewMode { return this._calendar.viewMode }
  private set _viewMode(value: ViewMode) { this._calendar.viewMode = value }
  private get _yearRangeStart(): number { return this._calendar.yearRangeStart }
  private set _yearRangeStart(value: number) { this._calendar.yearRangeStart = value }
  private get _selected(): CalendarDate | null { return this._calendar.selected }
  private set _selected(value: CalendarDate | null) { this._calendar.selected = value }
  private get _hovered(): CalendarDate | null { return this._calendar.hoveredDate }
  private set _hovered(value: CalendarDate | null) { this._calendar.hoveredDate = value }
  private get _hoveredBtn(): 'prev' | 'next' | 'title' | null {
    return this._calendar.hoveredButton
  }
  private set _hoveredBtn(value: 'prev' | 'next' | 'title' | null) {
    this._calendar.hoveredButton = value
  }
  private get _hoveredMonth(): number { return this._calendar.hoveredMonth }
  private set _hoveredMonth(value: number) { this._calendar.hoveredMonth = value }
  private get _hoveredYear(): number { return this._calendar.hoveredYear }
  private set _hoveredYear(value: number) { this._calendar.hoveredYear = value }
  private _ownerInput = false
  private _candidateActivated = false
  private _confirmOnEnter = true
  private _confirmOnDateClick = false
  protected override get popupContext(): PopupContext { return this.hostSurface?.context() ?? super.popupContext }
  protected override requestPopupPaint(fallback?: () => void): void { if (this.hostSurface) this.hostSurface.repaint(); else super.requestPopupPaint(fallback) }
  constructor(private readonly hostSurface?: { context: () => PopupContext; repaint: () => void }) {
    super()
    this.setPopupSurfaceRoot(new PopupRenderNode({
      paint: (_node, context, offset) => this._paintSurface(context, offset),
      onPointerDown: (_node, event) => this._handleSurfacePointerDown(event),
      onPointerMove: (_node, event) => this._handleSurfacePointerMove(event),
      onPointerLeave: (_node, event) => this._handleSurfaceHoverExit(event),
      onPointerUp: (_node, event) => this._handleSurfacePointerUp(event),
      onPointerCancel: (_node, event) => this._handleSurfaceSequenceCancel(event),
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

  debugState(): {
    segments: Record<string, { x: number; y: number; w: number; h: number }>
    datePrecision: 'day' | 'month' | 'year'
    cellSize: number; headerHeight: number; padding: number; footerHeight: number
    panelX: number
    panelY: number
    panelW: number
    panelH: number
    anchorRect: { x: number; y: number; w: number; h: number }
    viewMode: ViewMode
    viewYear: number
    viewMonth: number
    yearRangeStart: number
    selected: CalendarDate | null
    showTime: boolean
    timePrecision: CalendarTimePrecision
    selectedTime: CalendarTime
    activeSegment: PopupSegment | null
    activeTimeSegment: PopupTimeSegment | null
  }
  debugState(popupContext: PopupContext = this.popupContext): {
    segments: Record<string, { x: number; y: number; w: number; h: number }>
    datePrecision: 'day' | 'month' | 'year'
    cellSize: number; headerHeight: number; padding: number; footerHeight: number
    panelX: number
    panelY: number
    panelW: number
    panelH: number
    anchorRect: { x: number; y: number; w: number; h: number }
    viewMode: ViewMode
    viewYear: number
    viewMonth: number
    yearRangeStart: number
    selected: CalendarDate | null
    showTime: boolean
    timePrecision: CalendarTimePrecision
    selectedTime: CalendarTime
    activeSegment: PopupSegment | null
    activeTimeSegment: PopupTimeSegment | null
  } {
    const layout = this._layout(popupContext)
    return {
      segments: this._segmentRects(layout),
      datePrecision: this._calendar.selectionPrecision, cellSize: layout.cs, headerHeight: layout.headerH, padding: layout.style.padding, footerHeight: layout.footerH,
      panelX: layout.panelX,
      panelY: layout.panelY,
      panelW: layout.panelW,
      panelH: layout.panelH,
      anchorRect: { ...layout.anchorRect },
      viewMode: this._viewMode,
      viewYear: this._viewYear,
      viewMonth: this._viewMonth,
      yearRangeStart: this._yearRangeStart,
      selected: this._selected ? { ...this._selected } : null,
      showTime: this._showTime,
      timePrecision: this._timePrecision,
      selectedTime: { ...this._selectedTime },
      activeSegment: this._activeSegment,
      activeTimeSegment: isPopupTimeSegment(this._activeSegment) ? this._activeSegment : null,
    }
  }

  // 同步日历视图到指定年月（键盘输入年/月时调用）
  syncView(year: number, month: number): void {
    if (!this.visible) return
    const nextYear = year > 0 ? year : this._viewYear
    const nextMonth = month >= 1 && month <= 12 ? month : this._viewMonth
    this._calendar.syncView(nextYear, nextMonth)
  }

  syncSelected(selected: CalendarDate | null, selectedTime?: CalendarTime | null, opts?: {
    showTime?: boolean
    timePrecision?: CalendarTimePrecision
  }): void {
    this._calendar.syncSelected(selected, { alignView: selected !== null })
    if (opts?.showTime !== undefined) {
      this._showTime = opts.showTime
    }
    if (opts?.timePrecision !== undefined) {
      this._timePrecision = opts.timePrecision
    }
    const visible = this._visibleSegments()
    if (this._activeSegment && !visible.includes(this._activeSegment)) {
      this._activeSegment = null; this._segmentInputBuffer = ''; this._segmentInputFresh = true
    }
    if (this._hoveredSegment && !visible.includes(this._hoveredSegment)) this._hoveredSegment = null
    if (selectedTime) {
      this._selectedTime = normalizeTime(selectedTime)
      if (this._timePrecision === 'minute') this._selectedTime.second = 0
    }
    if (!this.visible) return
    this.requestPopupPaint()
  }

  open(opts: {
    anchor: PopupAnchor
    selected: CalendarDate | null
    datePrecision?: 'year' | 'month' | 'day'
    ownerInput?: boolean
    confirmOnEnter?: boolean
    confirmOnDateClick?: boolean
    selectedTime?: CalendarTime | null
    showTime?: boolean
    timePrecision?: CalendarTimePrecision
    onSelect: (date: CalendarDate, time?: CalendarTime) => boolean | void
    clearable?: boolean
    onClear?: () => boolean | void
    onTab?: (direction: 1 | -1) => void
    onClose: () => void
  }): void {
    if (this.popupOpen) this.close()
    ++this._session
    const previousFocus = FocusManager.instance.current
    this._anchor = opts.anchor
    this._onSelect = opts.onSelect
    this._clearable = opts.clearable ?? false
    this._onClear = opts.onClear
    this._onTab = opts.onTab
    this._onClose = opts.onClose
    this._showTime = opts.showTime ?? false
    this._timePrecision = opts.timePrecision ?? 'second'

    this._ownerInput = opts.ownerInput ?? false; this._candidateActivated = false
    this._confirmOnEnter = opts.confirmOnEnter ?? true
    this._confirmOnDateClick = opts.confirmOnDateClick ?? false
    this._calendar.selectionPrecision = opts.datePrecision ?? 'day'
    const sel = opts.selected
    const t = today()
    this._calendar.reset(sel, t)
    this._hoveredFooter = null
    this._selectedTime = normalizeTime(opts.selectedTime)
    if (this._timePrecision === 'minute') this._selectedTime.second = 0
    this._activeSegment = null
    this._segmentInputBuffer = ''
    this._segmentInputFresh = true
    this._hoveredSegment = null

    this.resetPopupSurface()
    this.openPopup({ owner: resolvePopupAnchorTarget(opts.anchor), ...(this._ownerInput ? { interactionMode: 'nonmodal' as const } : {}) })
    if (previousFocus) FocusManager.instance.setFocus(previousFocus)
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

  onOutsidePointerDown(event: PopupPointerEvent): boolean {
    if (!this._hitAnchor(event.position)) return false
    this.close()
    return true
  }

  onWheel(_event: WheelPointerEvent): boolean {
    return true
  }

  private _handleSurfacePointerDown(event: PopupPointerEvent, popupContext: PopupContext = this.popupContext): void {
    const point = event.position
    this._candidateActivated = true
    if (this._hitAnchor(point)) {
      this.close()
      return
    }
    const layout = this._layout(popupContext)
    const footer = this._footerBtnAt(point, layout)
    if (footer === 'today') {
      const now = this._useNowShortcut ? new Date() : undefined
      this._selectDate(now ? { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() } : today())
      this._finishCalendarSelection(now)
      return
    }
    if (footer === 'clear') { this._clearAndClose(); return }
    if (footer === 'ok') { this._confirmAndClose(undefined, true); return }
    if (footer === 'cancel') { this.close(); return }
    const segment = this._segmentAt(point, layout)
    if (segment) {
      this._activateSegment(segment)
      return
    }

    const selected = this._calendar.handlePointerDown(
      point,
      this._calendarRect(layout),
      layout.style,
    )
    if (selected) this._finishCalendarSelection()
  }

  private get _useNowShortcut(): boolean {
    return this._showTime && this._timePrecision === 'second' && this._calendar.selectionPrecision === 'day'
  }

  private _finishCalendarSelection(now?: Date): void {
    // Only the Now shortcut replaces pending time digits as well as the date.
    if (now) this._selectedTime = currentTime(now)
    else if (isPopupTimeSegment(this._activeSegment)) this._commitActiveSegment()
    this._activeSegment = null
    this._segmentInputBuffer = ''
    this._segmentInputFresh = true
    this._hoveredSegment = null
    if (now || (this._confirmOnDateClick && !this._showTime)) {
      this._confirmAndClose()
      return
    }
    this.requestPopupPaint()
  }

  private _handleSurfacePointerMove(event: PopupPointerEvent, popupContext: PopupContext = this.popupContext): void {
    const point = event.position
    const layout = this._layout(popupContext)
    let repaint = false

    const footer = this._footerBtnAt(point, layout)
    if (footer !== this._hoveredFooter) { this._hoveredFooter = footer; repaint = true }

    if (this._calendar.handlePointerMove(
      point,
      this._calendarRect(layout),
      layout.style,
    )) repaint = true

    const segment = this._segmentAt(point, layout)
    if (segment !== this._hoveredSegment) { this._hoveredSegment = segment; repaint = true }

    if (repaint) this.requestPopupPaint()
  }

  private _handleSurfacePointerUp(_event: PopupPointerEvent): void {}

  private _handleSurfaceHoverExit(_event: PopupPointerEvent): void {
    this._clearSurfaceHover()
  }

  private _handleSurfaceSequenceCancel(_event: PopupPointerEvent): void {
    this._clearSurfaceHover()
  }

  private _clearSurfaceHover(): void {
    let repaint = false
    if (this._calendar.clearHover()) repaint = true
    if (this._hoveredFooter !== null) {
      this._hoveredFooter = null
      repaint = true
    }
    if (this._hoveredSegment !== null) {
      this._hoveredSegment = null
      repaint = true
    }
    if (repaint) this.requestPopupPaint()
  }

  // ---- 内部逻辑 ----

  private _selectDate(d: CalendarDate): void {
    this._calendar.syncSelected(d)
  }

  private _confirmAndClose(tabDirection?: 1 | -1, useDisplayedDate = false): boolean {
    if (!this.popupOpen) return false
    const session = this._session
    const onSelect = this._onSelect
    const onTab = this._onTab
    this._commitActiveSegment()
    if (!this.popupOpen || this._session !== session) return false
    if (useDisplayedDate && !this._selected) {
      // Opening only positions the calendar; clicking OK explicitly accepts its displayed date.
      const base = this._selectionBase()
      const precision = this._calendar.selectionPrecision
      this._calendar.syncSelected({
        year: base.year,
        month: precision === 'year' ? 1 : base.month,
        day: precision === 'day' ? base.day : 1,
      }, { alignView: false })
    }
    let accepted: boolean | void = true
    runCleanupSteps([
      () => {
        if (!this.popupOpen || this._session !== session) return
        if (!this._selected) return
        if (this._showTime) accepted = onSelect?.(this._selected, { ...this._selectedTime })
        else accepted = onSelect?.(this._selected)
      },
      () => {
        // A callback may close, dispose, or reopen this popup. Only finish its original session.
        if (!this.popupOpen || this._session !== session) return
        if (accepted === false) this.requestPopupPaint()
        else {
          this.close()
          if (this._session === session + 1 && !this.popupOpen && tabDirection && onTab) onTab(tabDirection)
        }
      },
    ])
    return (accepted as boolean | void) !== false
  }

  private _clearAndClose(): boolean {
    const session = this._session
    if (!this._clearable || this._onClear?.() === false) {
      if (this.popupOpen && this._session === session) this.requestPopupPaint()
      return false
    }
    if (this.popupOpen && this._session === session) this.close()
    return true
  }

  private _activateTimeSegment(segment: PopupTimeSegment): void {
    this._activateSegment(segment)
  }

  private _activateSegment(segment: PopupSegment): void {
    if (!this._visibleSegments().includes(segment)) return
    if (this._activeSegment === segment) return
    this._commitActiveSegment()
    this._activeSegment = segment
    this._segmentInputBuffer = ''
    this._segmentInputFresh = true
    this.requestPopupPaint()
  }

  private _commitActiveSegment(): void {
    if (!this._activeSegment || this._segmentInputFresh || this._segmentInputBuffer === '') return
    this._setSegmentValue(this._activeSegment, Number(this._segmentInputBuffer))
    this._segmentInputBuffer = ''
    this._segmentInputFresh = true
  }

  private _setSegmentValue(segment: PopupSegment, value: number): void {
    if (!Number.isFinite(value)) return
    if (segment === 'year') {
      this._setSelectedDatePart('year', value)
      return
    }
    if (segment === 'month') {
      this._setSelectedDatePart('month', value)
      return
    }
    if (segment === 'day') {
      this._setSelectedDatePart('day', value)
      return
    }
    if (segment === 'hour') this._selectedTime.hour = Math.max(0, Math.min(23, value))
    if (segment === 'minute') this._selectedTime.minute = Math.max(0, Math.min(59, value))
    if (segment === 'second') this._selectedTime.second = Math.max(0, Math.min(59, value))
  }

  private _setSelectedDatePart(segment: PopupDateSegment, value: number): void {
    const base = this._selected ?? this._selectionBase()
    const year = segment === 'year' ? Math.max(1, Math.min(9999, Math.trunc(value))) : base.year
    const month = segment === 'month' ? Math.max(1, Math.min(12, Math.trunc(value))) : base.month
    const maxDay = daysInMonth(year, month)
    const day = segment === 'day' ? Math.max(1, Math.min(maxDay, Math.trunc(value))) : Math.min(base.day, maxDay)
    this._selectDate({ year, month, day })
  }

  private _stepSegment(segment: PopupSegment, delta: 1 | -1): void {
    this._commitActiveSegment()
    if (segment === 'year') { this._setSelectedDatePart('year', this._selectionBase().year + delta); return }
    if (segment === 'month') { this._selectDate(shiftMonths(this._selectionBase(), delta)); return }
    if (segment === 'day') { this._selectDate(shiftDays(this._selectionBase(), delta)); return }
    if (segment === 'hour') this._selectedTime.hour = (this._selectedTime.hour + delta + 24) % 24
    if (segment === 'minute') this._selectedTime.minute = (this._selectedTime.minute + delta + 60) % 60
    if (segment === 'second') this._selectedTime.second = (this._selectedTime.second + delta + 60) % 60
    this.requestPopupPaint()
  }

  private _advanceSegment(segment: PopupSegment): void {
    const order = this._visibleSegments()
    const next = order[order.indexOf(segment) + 1]
    this._activeSegment = next ?? null
    this._segmentInputBuffer = ''
    this._segmentInputFresh = true
    this.requestPopupPaint()
  }

  private _visibleSegments(): PopupSegment[] {
    const date: PopupSegment[] = this._calendar.selectionPrecision === 'year' ? ['year']
      : this._calendar.selectionPrecision === 'month' ? ['year', 'month'] : ['year', 'month', 'day']
    return this._showTime ? [...date, 'hour', 'minute', ...(this._timePrecision === 'second' ? ['second' as const] : [])] : date
  }

  private _segmentInputLength(segment: PopupSegment): number {
    return segment === 'year' ? 4 : 2
  }

  private _segmentFirstDigitMax(segment: PopupSegment): number | null {
    if (segment === 'year') return null
    if (segment === 'month') return 1
    if (segment === 'day') return 3
    if (segment === 'hour') return 2
    return 5
  }

  private _selectionBase(): CalendarDate {
    if (this._selected) return this._selected
    const td = today()
    if (td.year === this._viewYear && td.month === this._viewMonth) return td
    return { year: this._viewYear, month: this._viewMonth, day: 1 }
  }

  // ---- 命中检测 ----

  private _layout(popupContext: PopupContext): {
    anchorRect: { x: number; y: number; w: number; h: number }
    style: DatePickerStyleTokens
    popupStyle: PopupStyleTokens
    cs: number
    headerH: number
    timeH: number
    footerH: number
    panelX: number
    panelY: number
    panelW: number
    panelH: number
  } {
    const { style, available, paneWidth } = pickerMetrics(popupContext, 'date')
    const popupStyle = derivePopupStyle(popupContext.theme)
    const cs = style.cellSize
    const headerH = style.headerHeight
    const timeH = cs + style.padding
    const footerH = style.footerHeight
    const calendarW = paneWidth
    const segmentW = this._segmentRowWidth(style) + style.padding * 2
    const panelW = Math.min(available, Math.max(calendarW, segmentW))
    const panelH = headerH + cs + cs * 6 + style.padding + timeH + footerH
    const anchorRect = resolvePopupAnchorRect(this._anchor)

    const { panelX, panelY } = placePicker(popupContext, anchorRect, panelW, panelH)
    return { anchorRect, style, popupStyle, cs, headerH, timeH, footerH, panelX, panelY, panelW, panelH }
  }

  private _calendarRect(layout: ReturnType<DatePickerPopup['_layout']>) {
    return {
      x: layout.panelX,
      y: layout.panelY,
      width: layout.panelW,
    }
  }

  private _footerBtnAt(p: Offset, layout: ReturnType<DatePickerPopup['_layout']>): 'today' | 'clear' | 'ok' | 'cancel' | null {
    const count = this._clearable ? 4 : 3
    const col = pickerFooterIndex(p, layout, count)
    if (col === 0) return 'today'
    if (this._clearable && col === 1) return 'clear'
    if (col === count - 2) return 'ok'
    if (col === count - 1) return 'cancel'
    return null
  }

  private _segmentRowY(layout: ReturnType<DatePickerPopup['_layout']>): number {
    return layout.panelY + layout.headerH + layout.cs + layout.cs * 6 + layout.style.padding
  }

  private _segmentMetrics(style: DatePickerStyleTokens) {
    const digitW = Math.max(style.fontSize * 0.56, TextMeasurer.measureWidth('0', style.fontSize, style.fontFamily))
    const padding = Math.max(2, Math.floor(style.padding / 3))
    const separator = (segment: PopupSegment) => segment === 'month' || segment === 'day' ? '-' : segment === 'minute' || segment === 'second' ? ':' : ''
    return this._visibleSegments().map((segment, index) => ({ segment, separator: separator(segment),
      width: Math.ceil(digitW * (segment === 'year' ? 4 : 2) + padding * 2),
      gap: index === 0 ? 0 : segment === 'hour' ? Math.max(8, style.padding) : Math.max(4, TextMeasurer.measureWidth(separator(segment), style.fontSize, style.fontFamily)),
    }))
  }

  private _segmentRowWidth(style: DatePickerStyleTokens): number {
    return this._segmentMetrics(style).reduce((sum, field) => sum + field.width + field.gap, 0)
  }

  private _segmentRects(layout: ReturnType<DatePickerPopup['_layout']>): Record<string, { x: number; y: number; w: number; h: number }> {
    const y = this._segmentRowY(layout) + layout.style.padding / 2
    let x = layout.panelX + (layout.panelW - this._segmentRowWidth(layout.style)) / 2
    const rects: Record<string, { x: number; y: number; w: number; h: number }> = {}
    for (const field of this._segmentMetrics(layout.style)) {
      x += field.gap
      rects[field.segment] = { x, y, w: field.width, h: layout.cs }
      x += field.width
    }
    return rects
  }

  private _segmentAt(p: Offset, layout: ReturnType<DatePickerPopup['_layout']>): PopupSegment | null {
    const rects = this._segmentRects(layout)
    for (const segment of this._visibleSegments()) {
      const rect = rects[segment]!
      if (p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h) return segment
    }
    return null
  }

  // ---- 键盘 ----

  onEscape(e: KeyboardEvent): boolean {
    if (!this.visible) return false
    e.preventDefault()
    this.close()
    return true
  }

  get ownsTextInput(): boolean { return this.visible && this._ownerInput && this._activeSegment !== null }

  onKeyDown(e: KeyboardEvent): boolean {
    if (this._ownerInput) {
      if (isImeCompositionKey(e)) return false
      if (!this._activeSegment && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Enter', 'Escape'].includes(e.key)) return false
      if (e.key === 'Enter' && !this._candidateActivated) return false
      if (e.key !== 'Escape') this._candidateActivated = true
    }
    if (!this.visible) return false
    if (this._ownerInput && e.key === 'Escape') return this.onEscape(e)
    if (e.key === 'Enter' && !this._confirmOnEnter) {
      e.preventDefault(); this._commitActiveSegment(); this.requestPopupPaint(); return true
    }
    if (e.key === 'Tab' && this._onTab) {
      e.preventDefault()
      e.stopPropagation()
      this._confirmAndClose(e.shiftKey ? -1 : 1)
      return true
    }
    if (this._activeSegment) {
      const segment = this._activeSegment
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault()
        if (this._segmentInputFresh) { this._segmentInputBuffer = ''; this._segmentInputFresh = false }
        this._segmentInputBuffer += e.key
        const targetLength = this._segmentInputLength(segment)
        const firstDigitMax = this._segmentFirstDigitMax(segment)
        const complete = this._segmentInputBuffer.length >= targetLength
          || (this._segmentInputBuffer.length === 1 && firstDigitMax !== null && Number(this._segmentInputBuffer) > firstDigitMax)
        if (complete) {
          this._setSegmentValue(segment, Number(this._segmentInputBuffer))
          this._segmentInputBuffer = ''
          this._segmentInputFresh = true
          if (segment === 'year' || segment === 'month') {
            this._advanceSegment(segment)
          } else {
            this.requestPopupPaint()
          }
        } else {
          this.requestPopupPaint()
        }
        return true
      }
      if (e.key === 'Backspace') {
        e.preventDefault()
        if (this._segmentInputFresh) { this._segmentInputBuffer = ''; this._segmentInputFresh = false }
        this._segmentInputBuffer = this._segmentInputBuffer.slice(0, -1)
        this.requestPopupPaint()
        return true
      }
      if (e.key === 'ArrowUp') { e.preventDefault(); this._stepSegment(segment, 1); return true }
      if (e.key === 'ArrowDown') { e.preventDefault(); this._stepSegment(segment, -1); return true }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault(); this._commitActiveSegment()
        const order = this._visibleSegments(), index = order.indexOf(segment), next = order[index + (e.key === 'ArrowLeft' ? -1 : 1)]
        if (next) this._activateSegment(next)
        return true
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        this._commitActiveSegment()
        if (e.shiftKey) {
          const order = this._visibleSegments(), previous = order[order.indexOf(segment) - 1]
          this._activeSegment = previous ?? null; this._segmentInputBuffer = ''; this._segmentInputFresh = true; this.requestPopupPaint()
        } else this._advanceSegment(segment)
        return true
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        this._commitActiveSegment()
        this._confirmAndClose()
        return true
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        this._activeSegment = null
        this._segmentInputBuffer = ''
        this._segmentInputFresh = true
        this.requestPopupPaint()
        return true
      }
      return false
    }
    if (e.key === 'Tab') {
      this.close()
      return false
    }
    const result = this._calendar.handleKeyDown(e)
    if (result.activatedDate) this._confirmAndClose()
    return result.handled
  }

  // ---- 绘制 ----

  protected override onPopupClose(): void {
    ++this._session
    super.onPopupClose()
    this._onClose?.()
  }

  private _paintSurface(context: PaintContext, offset: Offset): void {
    const layout = this._layout(this.popupContext)
    const dl = new DrawList(context)
    const s = layout.style
    const cs = layout.cs
    const px = offset.x
    const py = offset.y
    const pw = layout.panelW
    const ph = layout.panelH

    // 面板背景
    drawPopupPanel(dl, px, py, pw, ph, layout.popupStyle)
    this._calendar.paint(
      context,
      dl,
      { x: px, y: py, width: pw },
      s,
      layout.popupStyle,
    )

    this._paintSegmentRow(dl, layout, offset, context)

    // ---- 底部按钮 ----
    const footerY = py + ph - layout.footerH
    const footerBtns: Array<{ key: 'today' | 'clear' | 'ok' | 'cancel'; label: string }> = [
      { key: 'today', label: this._useNowShortcut ? '现在' : '今天' },
      ...(this._clearable ? [{ key: 'clear' as const, label: '清空' }] : []),
      { key: 'ok', label: '确定' },
      { key: 'cancel', label: '取消' },
    ]
    paintPickerFooterButtons(
      dl,
      context.theme,
      { x: px, y: footerY, width: pw, height: layout.footerH },
      {
        padding: s.padding,
        separator: s.separator,
        footerButtonBg: s.footerButtonBg,
        borderRadius: layout.popupStyle.borderRadius,
        fontSize: s.fontSize,
        fontFamily: s.fontFamily,
        text: s.text,
        textDisabled: s.textDisabled,
        hoveredKey: this._hoveredFooter,
        buttons: footerBtns,
      },
    )
  }

  private _paintSegmentRow(dl: DrawList, layout: ReturnType<DatePickerPopup['_layout']>, offset: Offset, context: PaintContext): void {
    const s = layout.style
    const y = this._segmentRowY(layout) - layout.panelY + offset.y
    const panelX = offset.x
    dl.line(panelX + s.padding, y, panelX + layout.panelW - s.padding, y, s.separator, 1)
    const rects = this._segmentRects(layout)
    const selected = this._selected ?? this._selectionBase()
    const values: Record<PopupSegment, number> = {
      year: selected.year,
      month: selected.month,
      day: selected.day,
      hour: this._selectedTime.hour,
      minute: this._selectedTime.minute,
      second: this._selectedTime.second,
    }
    const lengths: Record<PopupSegment, number> = {
      year: 4,
      month: 2,
      day: 2,
      hour: 2,
      minute: 2,
      second: 2,
    }
    for (const segment of this._visibleSegments()) {
      const source = rects[segment]!
      const rect = {
        x: source.x - layout.panelX + offset.x,
        y: source.y - layout.panelY + offset.y,
        w: source.w,
        h: source.h,
      }
      const isSelected = this._activeSegment === segment
      const state = {
        selected: isSelected,
        hovered: this._hoveredSegment === segment,
      }
      const segmentBackground = resolveBgColor(s.cellBg, state)
      let selectedText = s.contrastText
      if (isSelected) {
        selectedText = paintPickerSlot(dl, context.theme, rect.x, rect.y + 2, rect.w, rect.h - 4)
      } else if (segmentBackground.a > 0) {
        dl.fillRect(rect.x, rect.y, rect.w, rect.h, segmentBackground, layout.popupStyle.borderRadius)
      }
      let text = String(values[segment]).padStart(lengths[segment], '0')
      if (isSelected && !this._segmentInputFresh) {
        text = this._segmentInputBuffer.padStart(lengths[segment], '_')
      }
      dl.fillText(
        text,
        rect.x + rect.w / 2,
        rect.y + rect.h / 2,
        isSelected ? selectedText : s.text,
        s.fontSize,
        s.fontFamily,
        'center',
        'middle',
      )
    }
    const sepY = y + s.padding / 2 + layout.cs / 2
    for (const field of this._segmentMetrics(s)) if (field.separator) {
      const rect = rects[field.segment]!
      dl.fillText(field.separator, rect.x - field.gap / 2 - layout.panelX + offset.x, sepY, s.textDisabled, s.fontSize, s.fontFamily, 'center', 'middle')
    }
  }

  dispose(): void {
    this.close()
    this.disposePopupSurface()
  }
}

// ---- RenderDatePicker（分段输入框）----
// 显示格式：日历图标 + YYYY-MM-DD，或日历图标 + YYYY-MM-DD HH:mm:ss
// 点击日期段 → 打开日历 popup
// 点击时间段（showTime=true）→ 直接键盘输入，输完自动跳下一段

type DateSegment = 'year' | 'month' | 'day'
type TimeSegment = 'hour' | 'minute' | 'second'
type ActiveSegment = DateSegment | TimeSegment | null

export type DatePickerValueChangeReason = 'selection' | 'segment' | 'step' | 'clear'

export interface DatePickerValueChangeDetail {
  readonly direction: 1 | -1
}

export class RenderDatePicker extends RenderBox implements
  InteractiveRenderObject,
  Focusable,
  ValueEditor<ISODate, DatePickerValueChangeReason, DatePickerValueChangeDetail> {
  override get paintBounds() { return triggerPaintBounds(super.paintBounds, this.currentTheme) }
  static override debugTypeName = 'RenderDatePicker'
  private _value: ISODate = ''
  get value(): ISODate { return this._value }
  set value(v: ISODate) {
    if (v === this._value) return
    this._value = v
    this._parseValue()
    if (this._popup.visible) {
      this._popup.syncSelected(this._hasDate ? {
        year: this._year,
        month: this._month,
        day: this._day,
      } : null)
    }
    this.markNeedsPaint()
  }

  getValue(): ISODate {
    return this.value
  }

  setValue(value: ISODate): void {
    if (value === this._value) return
    this.cancelEdit()
    this.value = value
  }

  subscribeValueChange(
    listener: ValueEditorValueChangeListener<
      ISODate,
      DatePickerValueChangeReason,
      DatePickerValueChangeDetail
    >,
  ): DisposeFn {
    return this._valueEditorEvents.subscribeValueChange(listener)
  }

  subscribeBlur(listener: ValueEditorBlurListener): DisposeFn {
    return this._valueEditorEvents.subscribeBlur(listener)
  }

  placeholder: string
  onChange?: (value: ISODate) => void
  private _disabled: boolean
  private _readonly: boolean
  private _status: FormFieldStatus
  private _prefixText: string
  private _suffixText: string
  private _clearable: boolean
  private readonly _focusRegistration = new FocusRegistration(this, () => !this.disabled && !this.readonly)
  private readonly _valueEditorEvents = new ValueEditorEventEmitter<
    ISODate,
    DatePickerValueChangeReason,
    DatePickerValueChangeDetail
  >()

  private _hovered = false
  private _focused = false
  private _popup: DatePickerPopup
  private _showTime: boolean
  private _timePrecision: CalendarTimePrecision

  // 当前激活的输入段
  private _activeSegment: ActiveSegment = null
  // 输入缓冲
  private _inputBuffer = ''
  private _inputFresh = true
  // 解析后的各段值（用于分段显示和编辑）
  private _year = 0
  private _month = 0
  private _day = 0
  private _hour = 0
  private _minute = 0
  private _second = 0
  private _hasDate = false  // 是否已有有效日期

  constructor(opts: RenderBoxOptions & {
    value?: ISODate
    placeholder?: string
    showTime?: boolean
    timePrecision?: CalendarTimePrecision
    onChange?: (value: ISODate) => void
    disabled?: boolean
    readonly?: boolean
    status?: FormFieldStatus
    prefixText?: string
    suffixText?: string
    clearable?: boolean
  }) {
    super(opts)
    this._value = opts.value ?? ''
    this.placeholder = opts.placeholder ?? (opts.showTime ? '选择日期时间' : '选择日期')
    this.onChange = opts.onChange
    this._popup = new DatePickerPopup()
    this._showTime = opts.showTime ?? false
    this._timePrecision = opts.timePrecision ?? 'second'
    this._disabled = opts.disabled ?? false
    this._readonly = opts.readonly ?? false
    this._status = opts.status ?? 'default'
    this._prefixText = opts.prefixText ?? ''
    this._suffixText = opts.suffixText ?? ''
    this._clearable = opts.clearable ?? false
    this._parseValue()
    this._focusRegistration.refresh()
  }

  get disabled(): boolean { return this._disabled }
  set disabled(disabled: boolean) {
    if (this._disabled === disabled) return
    this._disabled = disabled
    if (disabled) {
      runCleanupSteps([
        () => { this._hovered = false },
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
    if (this._readonly === readonly) return
    this._readonly = readonly
    if (readonly) {
      runCleanupSteps([
        () => { this._hovered = false },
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

  [GET_POPUP_ANCHOR_RECT](): { x: number; y: number; width: number; height: number } {
    const g = this.globalOffset
    return { x: g.x, y: g.y, width: this.size.width, height: this.size.height }
  }

  // ---- Focusable ----
  get isFocused(): boolean {
    return this._focused ||
      this._activeSegment !== null ||
      this._popup.visible
  }
  focusIn(): void {
    if (this.disabled || this.readonly) return
    if (this._focused) return
    this._focused = true
    this.markNeedsPaint()
  }
  focusOut(): void {
    const wasFocused = this._focused || this._activeSegment !== null
    if (!wasFocused) return
    const movingIntoOwnedPopup = this._popup.visible
    this._focused = false
    this._deactivate()
    this.markNeedsPaint()
    if (!movingIntoOwnedPopup) this._valueEditorEvents.emitBlur()
  }

  private _endLogicalFocusSession(): void {
    const wasFocused = this.isFocused
    runCleanupSteps([
      () => this._popup.close(),
      () => {
        this._focused = false
        this._deactivate()
      },
      () => { if (wasFocused) this._valueEditorEvents.emitBlur() },
    ])
  }

  requestFocus(): void {
    if (this.disabled || this.readonly || !FocusManager.available) return
    FocusManager.instance.setFocus(this)
  }

  blur(): void {
    this._popup.close()
    this.cancelEdit()
    if (!FocusManager.available) {
      this.focusOut()
      return
    }
    FocusManager.instance.clearFocusOf(this)
  }

  commitEdit(): boolean {
    const segment = this._activeSegment
    if (!segment || this._inputFresh || this._inputBuffer === '') return true
    const value = parseInt(this._inputBuffer, 10)
    if (isNaN(value)) return false
    runCleanupSteps([
      () => this._commitSegment(segment, value),
      () => this._clearPendingSegmentInput(),
    ])
    return true
  }

  cancelEdit(): void {
    this._clearPendingSegmentInput()
  }
  onKeyDown(event: KeyboardEvent): boolean {
    if (this.disabled || isImeCompositionKey(event) || event.ctrlKey || event.altKey || event.metaKey) return false
    if (this.readonly) {
      if (event.key === 'Escape' && this._popup.visible) {
        event.preventDefault()
        this._popup.close()
        this.markNeedsPaint()
        return true
      }
      return false
    }
    const seg = this._activeSegment
    if (!seg) {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
        event.preventDefault()
        this._openPopup()
        return true
      }
      if (event.key === 'Escape' && this._popup.visible) {
        event.preventDefault()
        this._popup.close()
        this.markNeedsPaint()
        return true
      }
      return false
    }

    if (event.key >= '0' && event.key <= '9') {
      event.preventDefault()
      if (this._inputFresh) { this._inputBuffer = ''; this._inputFresh = false }
      this._inputBuffer += event.key

      const maxLen = seg === 'year' ? 4 : 2
      const val = parseInt(this._inputBuffer, 10)

      const maxFirstDigit: Partial<Record<DateSegment | TimeSegment, number>> = {
        month: 1, day: 3, hour: 2, minute: 5, second: 5,
      }
      const mfd = maxFirstDigit[seg]
      const shouldCommit = this._inputBuffer.length >= maxLen ||
        (mfd !== undefined && this._inputBuffer.length === 1 && +this._inputBuffer[0]! > mfd)

      if (shouldCommit) {
        runCleanupSteps([
          () => this._commitSegment(seg, val),
          () => this._advanceSegment(seg),
        ])
      } else {
        this.markNeedsPaint()
      }
      return true
    }

    if (event.key === 'Backspace') {
      event.preventDefault()
      if (this._inputFresh) { this._inputBuffer = ''; this._inputFresh = false }
      this._inputBuffer = this._inputBuffer.slice(0, -1)
      this.markNeedsPaint()
      return true
    }

    if (event.key === 'ArrowUp')   { event.preventDefault(); this._stepSeg(seg, 1);  return true }
    if (event.key === 'ArrowDown') { event.preventDefault(); this._stepSeg(seg, -1); return true }

    if (event.key === 'Tab' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const backward = event.key === 'ArrowLeft' || (event.key === 'Tab' && event.shiftKey)
      runCleanupSteps([
        () => this.commitEdit(),
        () => this._advanceSegment(seg, backward ? -1 : 1, event.key === 'Tab'),
      ])
      return true
    }

    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault()
      runCleanupSteps([
        () => { if (event.key === 'Enter') this.commitEdit() },
        () => this._deactivate(),
      ])
      return true
    }
    return false
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const inputStyle = this._inputTokens(context.theme)
    this.size = constrainSize(constraints, {
      width: constraints.maxWidth === Infinity ? (this._showTime ? this._dateTimeWidthHint() : 140) : constraints.maxWidth,
      height: inputStyle.height,
    })
  }

  override getMinLayoutWidthHint(): number | undefined {
    return this._showTime ? this._dateTimeWidthHint() : 140
  }

  private _parseValue(): void {
    const date = parseISO(this._value)
    if (date) {
      this._year = date.year; this._month = date.month; this._day = date.day
      this._hasDate = true
    } else {
      this._year = 0; this._month = 0; this._day = 0
      this._hasDate = false
    }
    const time = extractTimeValue(this._value)
    this._hour = time?.hour ?? 0
    this._minute = time?.minute ?? 0
    this._second = time?.second ?? 0
    if (this._timePrecision === 'minute') this._second = 0
  }

  private _buildValue(): string {
    if (!this._hasDate) return ''
    const dateStr = toISO({ year: this._year, month: this._month, day: this._day })
    if (!this._showTime) return dateStr
    return `${dateStr}T${formatTimeValue({
      hour: this._hour,
      minute: this._minute,
      second: this._second,
    }, this._timePrecision)}`
  }

  private _displayValue(): string {
    if (!this._hasDate) return ''
    const dateStr = toISO({ year: this._year, month: this._month, day: this._day })
    if (!this._showTime) return dateStr
    return `${dateStr} ${formatTimeValue({
      hour: this._hour,
      minute: this._minute,
      second: this._second,
    }, this._timePrecision)}`
  }

  private _dateTimeWidthHint(): number {
    return this._timePrecision === 'minute' ? 190 : 220
  }

  private _segmentMetrics(style: TextInputStyleTokens = this._inputStyle()) {
    const fs = style.fontSize
    const font = style.fontFamily
    const digitW = Math.max(fs * 0.56, TextMeasurer.measureWidth('0', fs, font))
    const dateSepW = Math.max(4, TextMeasurer.measureWidth('-', fs, font))
    const timeSepW = Math.max(4, TextMeasurer.measureWidth(':', fs, font))
    const dateSepPad = 0
    const timeSepPad = 0
    const timeGapW = TextMeasurer.measureWidth(' ', fs, font)
    return { digitW, dateSepW, timeSepW, dateSepPad, timeSepPad, timeGapW }
  }

  // 各段在输入框内的 x 范围（相对于 widget 左边）
  private _segmentRects(style: TextInputStyleTokens = this._inputStyle()): Record<DateSegment | TimeSegment, { x: number; w: number }> {
    const startX = this._triggerLocalLayout(style).valueRect.x
    return this._segmentsAt(style, startX)
  }

  private _segmentsAt(style: TextInputStyleTokens, startX: number) {
    const { digitW, dateSepW, timeSepW, dateSepPad, timeSepPad, timeGapW } = this._segmentMetrics(style)

    const yearW  = digitW * 4
    const monthW = digitW * 2
    const dayW   = digitW * 2
    const hourW  = digitW * 2
    const minW   = digitW * 2
    const secW   = digitW * 2
    const dateSepSlot = dateSepW + dateSepPad * 2
    const timeSepSlot = timeSepW + timeSepPad * 2

    let x = startX
    const year  = { x, w: yearW };  x += yearW + dateSepSlot
    const month = { x, w: monthW }; x += monthW + dateSepSlot
    const day   = { x, w: dayW };   x += dayW

    if (this._showTime) x += timeGapW

    const hour   = { x, w: hourW };  x += hourW + timeSepSlot
    const minute = { x, w: minW };   x += minW + timeSepSlot
    const second = { x, w: secW }

    return { year, month, day, hour, minute, second }
  }

  private _segmentAt(localX: number): ActiveSegment {
    const rects = this._segmentRects()
    for (const [seg, rect] of Object.entries(rects) as Array<[ActiveSegment, { x: number; w: number }]>) {
      if (!this._showTime && (seg === 'hour' || seg === 'minute' || seg === 'second')) continue
      if (this._timePrecision === 'minute' && seg === 'second') continue
      if (localX >= rect.x && localX <= rect.x + rect.w) return seg
    }
    return null
  }

  private _activateSegment(seg: ActiveSegment): void {
    if (this._activeSegment === seg && !this._inputFresh) return
    this._activeSegment = seg
    this._inputBuffer = ''
    this._inputFresh = true

    if (seg && this._popup.visible) {
      // 所有段都走键盘输入，关闭 popup。
      this._popup.close()
    }
    this.markNeedsPaint()
  }

  private _openPopup(): void {
    if (this.disabled || this.readonly) return
    if (this._popup.visible) {
      this._popup.close()
      this.markNeedsPaint()
      return
    }
    this._deactivate()
    this._popup.open({
      anchor: this as PopupAnchorTarget,
      selected: this._hasDate ? { year: this._year, month: this._month, day: this._day } : null,
      selectedTime: { hour: this._hour, minute: this._minute, second: this._second },
      showTime: this._showTime,
      timePrecision: this._timePrecision,
      confirmOnDateClick: true,
      onSelect: (d, time) => {
        const previousValue = this._value
        this._year = d.year; this._month = d.month; this._day = d.day
        this._hasDate = true
        if (this._showTime) {
          this._hour = time?.hour ?? this._hour
          this._minute = time?.minute ?? this._minute
          this._second = time?.second ?? this._second
          if (this._timePrecision === 'minute') this._second = 0
        }
        this._value = this._buildValue()
        this._publishValueChange(previousValue, 'selection')
        this.markNeedsPaint()
      },
      onClose: () => {
        this._activeSegment = null
        this.markNeedsPaint()
      },
    })
    this.markNeedsPaint()
  }


  private _commitSegment(seg: DateSegment | TimeSegment, val: number): void {
    if (isNaN(val)) return
    const previousValue = this._value
    if (seg === 'year')   this._year   = Math.max(1, Math.min(9999, val))
    if (seg === 'month')  this._month  = Math.max(1, Math.min(12, val))
    if (seg === 'day')    this._day    = Math.max(1, Math.min(daysInMonth(this._year || new Date().getFullYear(), this._month || 1), val))
    if (seg === 'hour')   this._hour   = Math.max(0, Math.min(23, val))
    if (seg === 'minute') this._minute = Math.max(0, Math.min(59, val))
    if (seg === 'second') this._second = Math.max(0, Math.min(59, val))
    this._syncSegmentDate(seg)
    if (!this._hasDate) return
    this._value = this._buildValue()
    this._publishValueChange(previousValue, 'segment')
  }

  private _syncSegmentDate(seg: DateSegment | TimeSegment): void {
    if (this._year > 0 && this._month > 0 && this._day > 0) {
      if (seg === 'year' || seg === 'month') this._day = Math.min(this._day, daysInMonth(this._year, this._month))
      this._hasDate = true
    }
    // 年/月变化时同步日历视图
    if ((seg === 'year' || seg === 'month') && this._popup.visible) {
      this._popup.syncView(this._year, this._month)
    }
  }

  private _stepSeg(seg: DateSegment | TimeSegment, dir: 1 | -1): void {
    const previousValue = this._value
    if (seg === 'year' || seg === 'month' || seg === 'day') {
      const base = { year: this._year || new Date().getFullYear(), month: this._month || 1, day: this._day || 1 }
      const next = seg === 'day' ? shiftDays(base, dir) : seg === 'month' ? shiftMonths(base, dir)
        : { ...base, year: Math.max(1, Math.min(9999, base.year + dir)) }
      if (this._hasDate) {
        this._year = next.year
        this._month = next.month
        this._day = next.day
      } else if (seg === 'year') this._year = next.year
      else if (seg === 'month') this._month = next.month
      else this._day = this._day ? next.day : 1
    }
    if (seg === 'hour')   this._hour   = (this._hour   + dir + 24) % 24
    if (seg === 'minute') this._minute = (this._minute + dir + 60) % 60
    if (seg === 'second') this._second = (this._second + dir + 60) % 60
    this._inputBuffer = ''
    this._inputFresh = true
    this._syncSegmentDate(seg)
    if (!this._hasDate) { this.markNeedsPaint(); return }
    this._value = this._buildValue()
    runCleanupSteps([
      () => this._publishValueChange(previousValue, 'step', { direction: dir }),
      () => this.markNeedsPaint(),
    ])
  }

  private _advanceSegment(seg: DateSegment | TimeSegment, direction = 1, exit = true): void {
    const order: Array<DateSegment | TimeSegment> = this._showTime
      ? this._timePrecision === 'minute'
        ? ['year', 'month', 'day', 'hour', 'minute']
        : ['year', 'month', 'day', 'hour', 'minute', 'second']
      : ['year', 'month', 'day']
    const idx = order.indexOf(seg)
    const next = order[idx + direction]
    if (next) {
      this._activeSegment = next
      this._inputBuffer = ''
      this._inputFresh = true
    } else if (exit) {
      this._deactivate()
    }
    this.markNeedsPaint()
  }

  private _deactivate(): void {
    this._activeSegment = null
    this._inputBuffer = ''
    this._inputFresh = true
    this.markNeedsPaint()
  }

  private _clearPendingSegmentInput(): void {
    if (this._inputBuffer === '' && this._inputFresh) return
    this._inputBuffer = ''
    this._inputFresh = true
    this.markNeedsPaint()
  }

  private _publishValueChange(
    previousValue: ISODate,
    reason: DatePickerValueChangeReason,
    detail?: DatePickerValueChangeDetail,
  ): void {
    const steps: DisposeFn[] = [
      () => this.onChange?.(this._value),
    ]
    if (previousValue !== this._value) {
      steps.push(() => this._valueEditorEvents.emitValueChange({
        value: this._value,
        previousValue,
        reason,
        detail,
      }))
    }
    runCleanupSteps(steps)
  }

  performPaint(context: PaintContext, offset: Offset): void {
    context = formFieldPaintContext(context, this.themeForLayoutMetrics(context.theme))
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w } = this.size
    const s = this._inputTokens(context.theme)
    const readonlyVisual = this.readonly && !this.disabled
    const textColor = resolveFormFieldTextColor(s, this.disabled)
    const placeholderColor = resolveFormFieldPlaceholderColor(s, this.disabled)
    const shell = paintTriggerFieldShell(context, offset, w, {
      editable: true,
      readonly: readonlyVisual,
      height: this.size.height,
      focused: readonlyVisual ? false : this._popup.visible || this._focused || this._activeSegment !== null,
      hovered: readonlyVisual ? false : this._hovered,
      disabled: this.disabled,
      status: this.status,
      ...this._triggerOptions(s),
      trailingIcon: this._popup.visible ? 'chevron-up' : 'chevron-down',
      trailingIconColor: this.disabled
        ? s.textDisabled
        : readonlyVisual ? placeholderColor : textColor,
    })
    const fieldHeight = shell.fieldHeight

    const isOpen = this._popup.visible
    const isActive = this._activeSegment !== null

    const fullDate = this._displayValue()
    if (this.tooltip === this._overflowDate) {
      this._overflowDate = fullDate && TextMeasurer.measureWidth(fullDate, s.fontSize, s.fontFamily) > shell.valueRect.w
        ? fullDate : undefined
      this.tooltip = this._overflowDate
    }
    if (shell.valueRect.w > 0) {
      dl.pushClip(shell.valueRect.x, y + 2, shell.valueRect.w, Math.max(0, fieldHeight - 4))

      if (!this._hasDate && !this._activeSegment) {
        // placeholder
        const rects = this._segmentsAt(s, shell.valueRect.x - x)
        paintSingleLineText(dl, {
          text: this.placeholder,
          x: x + rects.year.x,
          y: y + fieldHeight / 2,
          maxWidth: Math.max(0, shell.valueRect.x + shell.valueRect.w - (x + rects.year.x)),
          color: placeholderColor,
          fontSize: s.fontSize,
          fontFamily: s.fontFamily,
        })
      } else if (!isActive) {
        const rects = this._segmentsAt(s, shell.valueRect.x - x)
        paintSingleLineText(dl, {
          text: this._displayValue(),
          x: x + rects.year.x,
          y: y + fieldHeight / 2,
          maxWidth: Math.max(0, shell.valueRect.x + shell.valueRect.w - (x + rects.year.x)),
          color: textColor,
          fontSize: s.fontSize,
          fontFamily: s.fontFamily,
        })
      } else {
        // 分段绘制
        const rects = this._segmentsAt(s, shell.valueRect.x - x)
        const segments: Array<{ key: DateSegment | TimeSegment; val: number; len: number }> = [
          { key: 'year',   val: this._year,   len: 4 },
          { key: 'month',  val: this._month,  len: 2 },
          { key: 'day',    val: this._day,    len: 2 },
          ...(this._showTime ? [
            { key: 'hour'   as TimeSegment, val: this._hour,   len: 2 },
            { key: 'minute' as TimeSegment, val: this._minute, len: 2 },
            ...(this._timePrecision === 'second' ? [{ key: 'second' as TimeSegment, val: this._second, len: 2 }] : []),
          ] : []),
        ]

        for (const seg of segments) {
          const rect = rects[seg.key]
          const isActiveSeg = this._activeSegment === seg.key

          // 激活段高亮背景
          const selectedText = isActiveSeg
            ? paintActiveSegment(dl, context.theme, s, x + rect.x, y, rect.w, fieldHeight)
            : undefined

          // 显示值
          let displayStr: string
          if (isActiveSeg && !this._inputFresh) {
            displayStr = this._inputBuffer.padStart(seg.len, '_')
          } else {
            const isDateSeg = seg.key === 'year' || seg.key === 'month' || seg.key === 'day'
            displayStr = (this._hasDate || !isDateSeg)
              ? String(seg.val).padStart(seg.len, '0')
              : ''.padStart(seg.len, '-')
          }

          const color = selectedText ?? (this._hasDate ? textColor : placeholderColor)
          dl.fillText(displayStr, x + rect.x, y + fieldHeight / 2, color, s.fontSize, s.fontFamily, 'left', 'middle')
        }

        // 分隔符
        const fs = s.fontSize
        const { dateSepPad, timeSepPad, timeGapW } = this._segmentMetrics(s)
        const sepColor = placeholderColor
        const r = rects
        dl.fillText('-', x + r.year.x + r.year.w + dateSepPad,   y + fieldHeight / 2, sepColor, fs, s.fontFamily, 'left', 'middle')
        dl.fillText('-', x + r.month.x + r.month.w + dateSepPad, y + fieldHeight / 2, sepColor, fs, s.fontFamily, 'left', 'middle')
        if (this._showTime) {
          dl.fillText(' ', x + r.day.x + r.day.w + Math.max(0, Math.floor((timeGapW - TextMeasurer.measureWidth(' ', fs, s.fontFamily)) / 2)), y + fieldHeight / 2, sepColor, fs, s.fontFamily, 'left', 'middle')
          dl.fillText(':', x + r.hour.x + r.hour.w + timeSepPad,   y + fieldHeight / 2, sepColor, fs, s.fontFamily, 'left', 'middle')
          if (this._timePrecision === 'second') {
            dl.fillText(':', x + r.minute.x + r.minute.w + timeSepPad, y + fieldHeight / 2, sepColor, fs, s.fontFamily, 'left', 'middle')
          }
        }
      }

      dl.popClip()
    }

  }

  onPointerDown(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (this.disabled || this.readonly || !pointInField(this, e.position)) return
    const layout = this._triggerLayout()
    if (pointInFormFieldRect(layout.clearRect, e.position)) {
      this._clearValue()
      return
    }
    FocusManager.instance.setFocus(this)
    if (pointInFormFieldRect(layout.trailingRect, e.position)) {
      this._openPopup()
      this.markNeedsPaint()
      return
    }
    const localX = e.position.x - this.globalOffset.x
    const seg = this._segmentAt(localX)

    if (seg) {
      // 点击任意段 → 键盘输入模式
      if (this._activeSegment !== seg) {
        this._activateSegment(seg)
      }
    } else {
      // 点击图标或箭头区域 → 切换日历 popup
      this._openPopup()
    }
    this.markNeedsPaint()
  }

  onPointerMove(e: PointerEvent): void {
    const wasHovered = this._hovered
    this._hovered = !this.disabled && !this.readonly && pointInField(this, e.position)
    if (this._hovered !== wasHovered) this.markNeedsPaint()
  }

  onPointerUp(_e: PointerEvent): void {}

  onPointerCancel(_e: PointerEvent): void {
    this._hovered = false
    this.markNeedsPaint()
  }

  onPointerLeave(_e: PointerEvent): void {
    if (!this._hovered) return
    this._hovered = false
    this.markNeedsPaint()
  }

  dispose(): void {
    this._focusRegistration.release()
    this._popup.dispose()
    this._valueEditorEvents.dispose()
    this._hovered = false
    super.dispose()
  }

  private _inputTokens(theme: ResolvedTheme): TextInputStyleTokens {
    return deriveTextInputStyle(theme)
  }

  private _inputStyle(): TextInputStyleTokens {
    return this._inputTokens(this.themeForLayoutMetrics())
  }

  private _showClearButton(): boolean {
    return this.clearable && !this.disabled && !this.readonly && this.value.length > 0
  }

  private _clearValue(): void {
    if (!this._showClearButton()) return
    const previousValue = this._value
    this._popup.close()
    this._value = ''
    this._parseValue()
    this._deactivate()
    this._publishValueChange(previousValue, 'clear')
    this.markNeedsPaint()
  }

  // Keep segment hit testing, clear/expand targets and the painted field in sync.
  private _overflowDate?: string

  private _triggerOptions(style: TextInputStyleTokens) {
    const options = {
      prefixText: this.prefixText,
      suffixText: this.suffixText,
      showClearButton: this._showClearButton(),
      reserveTrailingWidth: style.fontSize,
    }
    const decorated = { ...options, leadingIcon: 'calendar' as const }
    if (!this._hasDate && !this._activeSegment) return decorated

    const segments = this._segmentsAt(style, 0)
    const last = !this._showTime ? segments.day : this._timePrecision === 'minute' ? segments.minute : segments.second
    const required = Math.ceil(Math.max(last.x + last.w,
      TextMeasurer.measureWidth(this._displayValue(), style.fontSize, style.fontFamily)))
    const layout = layoutFormFieldInlineContent(style, { x: 0, y: 0 }, this.size.width, this.size.height, decorated)
    if (layout.valueRect.w >= required) return decorated
    const plain = layoutFormFieldInlineContent(style, { x: 0, y: 0 }, this.size.width, this.size.height, options)
    if (plain.valueRect.w >= required || !options.showClearButton) return options
    return { ...options, showClearButton: false }
  }

  private _triggerLayout() {
    const style = this._inputStyle()
    return layoutFormFieldInlineContent(style, this.globalOffset, this.size.width, this.size.height, this._triggerOptions(style))
  }

  private _triggerLocalLayout(style: TextInputStyleTokens = this._inputStyle()) {
    return layoutFormFieldInlineContent(style, { x: 0, y: 0 }, this.size.width, this.size.height, this._triggerOptions(style))
  }

}
