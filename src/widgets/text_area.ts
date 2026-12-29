import { RenderScrollBox } from '../layout/render_scroll_box'
import { isImeCompositionKey } from '../core/keyboard_event'
// TextArea: 多行文本输入框
// 支持自动折行（word wrap）、垂直滚动、光标定位、选区、键盘导航、IME 组字

import { unionRect } from '../core/geometry'
import { type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import {
  hitTestScrollbarGeometry,
  paintVBar,
  resolveScrollbarGeometry,
  type ScrollbarGeometry,
} from '../rendering/scrollbar'
import type { BoxConstraints, LayoutContext, Offset, Rect } from '../core/render_object'
import { RenderObject } from '../core/render_object'
import { runCleanupSteps } from '../core/disposable'
import { TextMeasurer } from '../core/text_measurer'
import type { PointerEvent, WheelPointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import { pointerKey } from '../gestures/pointer_identity'
import { ScrollbarAxisController } from '../gestures/scrollbar_interaction_controller'
import { FocusManager, FocusRegistration, type Focusable } from '../core/focus_manager'
import { graphemeBoundaries, hitTestGrapheme, nextGraphemeBoundary, previousGraphemeBoundary, snapColumnToGraphemeBoundary } from '../core/grapheme'
import { SelectionController } from '../core/selection_controller'
import { limitTextEdit, normalizeUtf16ScalarRange, resolveWordSelectionRange, utf16ScalarBoundary } from '../core/text_selection'
import { historyCommand, TextEditHistory, type TextEditSnapshot } from '../core/text_edit_history'
import { TextEditSession } from '../core/text_edit_session'
import { TextInputController } from '../core/text_input_controller'
import {
  deriveScrollbarStyle,
  deriveTextInputStyle,
  type ScrollbarStyleTokens,
  type TextInputStyleTokens,
} from '../theme/component_styles'
import {
  formFieldPaintContext,
  fieldCaretBounds,
  paintFormFieldShell,
  paintFieldActionIcon,
  pointInFormFieldRect,
  resolveFormFieldPlaceholderColor,
  resolveFormFieldTextColor,
  type FormFieldStatus,
} from './form_field_shell'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorBlurListener,
  type ValueEditorValueChangeListener,
} from './value_editor'

interface CursorPos {
  line: number
  col: number
  preferredX?: number
  atWrapEnd?: boolean
}

// 视觉行：一个逻辑行可能折成多个视觉行
interface VLine {
  logicLine: number   // 来自哪个逻辑行
  startCol: number    // 在逻辑行中的起始列
  text: string        // 该视觉行的文本片段
}

const DRAG_SLOP = 4

export type TextAreaValueChangeReason =
  | 'input'
  | 'composition'
  | 'paste'
  | 'keyboard'
  | 'clear'
  | 'undo'
  | 'redo'

export class RenderTextArea extends RenderScrollBox implements
  InteractiveRenderObject,
  Focusable,
  GestureArenaMember,
  ValueEditor<string, TextAreaValueChangeReason, undefined> {
  static override debugTypeName = 'RenderTextArea'
  readonly preventsPointerActivationOnAccept = true
  private _placeholder: string
  private _readonly: boolean
  onChange?: (value: string) => void
  onCommit?: (value: string) => void
  private _disabled: boolean
  private _status: FormFieldStatus
  private _clearable: boolean
  private _maxLength: number | null
  private _showCount: boolean

  private _lines: string[] = ['']
  private _focused = false
  private _hovered = false
  private _hoveredClearButton = false
  private readonly _focusRegistration = new FocusRegistration(this, () => !this.disabled)
  private _textInput = new TextInputController({ source: this, directionalSelection: true, onInvalidate: () => this._invalidateCaret() })
  private _editSession = new TextEditSession({
    controller: this._textInput,
    isActive: () => this._focused,
    syncComposer: () => this._syncToComposer(),
    scrollToCursor: () => this._scrollToCursor(),
    updateComposerPosition: () => this._updateTextareaPos(),
    invalidate: () => {
      this.markNeedsPaint()
      this._invalidateCaret()
    },
  })
  private readonly _history = new TextEditHistory()
  private _cursor: CursorPos = { line: 0, col: 0 }
  private _pendingNativeSelection = false
  private _composerFirstLine = 0
  private _composerLastLine = 0
  private _compositionRange: { start: CursorPos; end: CursorPos } | null = null
  private _selection = new SelectionController({ anchor: 0, focus: 0 })
  private _scrollY = 0
  // A layout pass can run on every popup paint. Preserve user scrolling
  // until the next edit or caret movement explicitly requests a reveal.
  private _manualScroll = false
  private _dragging = false
  private _lastDragX = -1
  private _lastDragY = -1
  private readonly _scrollbarController = new ScrollbarAxisController('vertical')
  private readonly _pendingGesture = new PendingPointerGesture()
  private _dragStartPosition?: Offset
  private readonly _valueEditorEvents =
    new ValueEditorEventEmitter<string, TextAreaValueChangeReason, undefined>()

  // 视觉行缓存
  private _vlines: VLine[] = []
  private _vlinesWidth = -1
  private _vlinesCompositionKey = ''
  // 每个逻辑行的折行结果缓存；null 表示该行需要重新折行
  private _lineWraps: (VLine[] | null)[] = []
  // 每个逻辑行的起始 flat offset 缓存，与 _vlines 同步失效
  private _lineStartFlat: number[] = []
  private _lastCaretDirtyRect?: Rect

  constructor(opts: RenderBoxOptions & {
    value?: string
    placeholder?: string
    readonly?: boolean
    onChange?: (value: string) => void
    onCommit?: (value: string) => void
    disabled?: boolean
    status?: FormFieldStatus
    clearable?: boolean
    maxLength?: number
    showCount?: boolean
  }) {
    super(opts)
    this._placeholder = opts.placeholder ?? ''
    this._readonly = opts.readonly ?? false
    this.onChange = opts.onChange
    this.onCommit = opts.onCommit
    this._disabled = opts.disabled ?? false
    this._status = opts.status ?? 'default'
    this._clearable = opts.clearable ?? false
    this._maxLength = normalizeMaxLength(opts.maxLength)
    this._showCount = opts.showCount ?? false
    if (opts.value !== undefined) this._lines = normalizeTextLength(opts.value, this._maxLength).split('\n')
    this._focusRegistration.refresh()
  }

  get value(): string { return this._lines.join('\n') }
  set value(v: string) {
    this._history.clear()
    v = normalizeTextLength(v, this._maxLength)
    this._lines = v.split('\n')
    this._invalidateAllLines()
    this._clampCursor()
    this._selection.clampRange(0, v.length)
    if (this._selection.hasRange) this._cursor = this._posFromFlat(this._selection.focus!)
    else this._collapseSelectionAtCursor()
    this._clampScrollY()
    if (this._focused) {
      this._editSession.refresh({ syncComposer: true })
    }
    this.markNeedsPaint()
  }

  get placeholder(): string { return this._placeholder }
  set placeholder(placeholder: string) {
    if (this._placeholder === placeholder) return
    this._placeholder = placeholder
    this.markNeedsPaint()
  }

  get showCount(): boolean { return this._showCount }
  set showCount(showCount: boolean) {
    if (this._showCount === showCount) return
    this._showCount = showCount
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get disabled(): boolean { return this._disabled }
  set disabled(disabled: boolean) {
    if (this._disabled === disabled) return
    this._disabled = disabled
    this.owner?.invalidateCursor(this)
    runCleanupSteps([
      () => {
        if (!disabled) return
        this._hovered = false
        this._hoveredClearButton = false
        if (this._focused) this._blur()
        else this._resetPointerInteraction()
      },
      () => this._focusRegistration.refresh(),
      () => this.markNeedsPaint(),
    ])
  }

  get readonly(): boolean { return this._readonly }
  set readonly(readonly: boolean) {
    if (this._readonly === readonly) return
    this._readonly = readonly
    if (this._focused) this._textInput.setComposerReadOnly(readonly)
    if (readonly && this._focused) {
      this._dragging = false
      this._scrollbarController.reset()
      this._pendingGesture.resolveTerminal(
        'rejected',
        () => { this._dragStartPosition = undefined },
        () => this._textInput.clearComposition(),
        () => this._restoreReadOnlyLine(),
      )
    }
    this.markNeedsPaint()
  }

  get status(): FormFieldStatus { return this._status }
  set status(status: FormFieldStatus) {
    if (this._status === status) return
    this._status = status
    this.markNeedsPaint()
  }

  get clearable(): boolean { return this._clearable }
  set clearable(clearable: boolean) {
    if (this._clearable === clearable) return
    this._clearable = clearable
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get maxLength(): number | null { return this._maxLength }
  set maxLength(maxLength: number | null) {
    const next = normalizeMaxLength(maxLength ?? undefined)
    if (this._maxLength === next) return
    this._maxLength = next
    this.value = this.value
    this.markNeedsPaint()
  }

  get isFocused(): boolean { return this._focused }
  focusIn(): void { this._focus() }
  focusOut(): void { this._blur() }

  getValue(): string { return this.value }
  setValue(value: string): void { this.value = value }
  subscribeValueChange(
    listener: ValueEditorValueChangeListener<string, TextAreaValueChangeReason, undefined>,
  ): () => void {
    return this._valueEditorEvents.subscribeValueChange(listener)
  }
  subscribeBlur(listener: ValueEditorBlurListener): () => void {
    return this._valueEditorEvents.subscribeBlur(listener)
  }
  requestFocus(): void {
    if (typeof window === 'undefined') return
    FocusManager.instance.setFocus(this)
  }
  blur(): void {
    if (typeof window === 'undefined') return
    FocusManager.instance.clearFocusOf(this)
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const s = deriveTextInputStyle(context.theme)
    const natural = s.fontSize * 6 + s.padding * 2 + (this.showCount ? s.helperGap + s.helperLineHeight : 0)
    this.size = {
      width: constraints.maxWidth === Infinity ? 300 : constraints.maxWidth,
      height: constraints.maxHeight === Infinity ? Math.max(constraints.minHeight, natural) : constraints.maxHeight,
    }
    this._invalidateAllLines()  // 宽度可能变化，失效缓存
    if (context.pass === 'measure') return
    if (this._focused) {
      if (this._manualScroll) this._clampScrollY()
      this._editSession.refreshLayout(!!this.parent, !this._manualScroll)
    } else {
      this._clampScrollY()
    }
  }

  private get _lineHeight(): number { return this._inputStyle().lineHeight }

  // 始终预留滚动条宽度，避免折行与滚动条显示之间的循环依赖
  private get _innerW(): number {
    const inputStyle = this._inputStyle()
    return Math.max(0, this.size.width - inputStyle.padding * 2 - this._scrollbarStyle().gutterSize - this._clearReservedWidth(inputStyle))
  }

  private get _totalContentH(): number {
    return this._getVLines().length * this._lineHeight
  }

  private get _viewH(): number {
    return Math.max(0, this._fieldHeight() - this._inputStyle().padding * 2)
  }

  private get _maxScrollY(): number {
    return Math.max(0, this._totalContentH - this._viewH)
  }

  private get _needsScrollbar(): boolean {
    return this._totalContentH > this._viewH
  }

  private get _sbDragging(): boolean {
    return this._scrollbarController.state.dragging
  }

  private _scrollbarGeometry(origin: Offset = this.globalOffset): ScrollbarGeometry {
    const inputStyle = this._inputStyle()
    const scrollbarStyle = this._scrollbarStyle()
    const state = this._scrollbarController.state
    const visualThickness = state.dragging
      ? scrollbarStyle.thumbPressedThickness
      : state.hovered
        ? scrollbarStyle.thumbHoveredThickness
        : scrollbarStyle.thumbThickness
    return resolveScrollbarGeometry({
      axis: 'vertical',
      trackRect: {
        x: origin.x + this.size.width - scrollbarStyle.gutterSize,
        y: origin.y + inputStyle.padding,
        width: scrollbarStyle.gutterSize,
        height: this._viewH,
      },
      viewportSize: this._viewH,
      contentSize: this._totalContentH,
      scrollOffset: this._scrollY,
      visualThickness,
      minThumbLength: scrollbarStyle.minThumbLength,
      endInset: scrollbarStyle.endInset,
    })
  }

  private _setScrollbarOffset(scrollOffset: number): void {
    const next = Math.max(0, Math.min(this._maxScrollY, scrollOffset))
    if (next === this._scrollY) return
    this._manualScroll = true
    this._scrollY = next
    if (this._focused) {
      this._editSession.refresh({ scrollToCursor: false })
    } else {
      this.markNeedsPaint()
    }
  }

  private _measureText(text: string): number {
    const inputStyle = this._inputStyle()
    return TextMeasurer.measureWidth(text, inputStyle.fontSize, inputStyle.fontFamily)
  }

  private _fieldHeight(style: TextInputStyleTokens = this._inputStyle()): number {
    const footer = style.helperGap + style.helperLineHeight
    const fits = this.size.height >= style.padding * 2 + style.lineHeight + footer
    return this.showCount && fits ? this.size.height - footer : this.size.height
  }

  private _showClearButton(): boolean {
    return this.clearable && !this.disabled && !this.readonly && this.value.length > 0
  }

  private _clearReservedWidth(style: TextInputStyleTokens = this._inputStyle()): number {
    if (!this._showClearButton()) return 0
    return Math.max(style.fontSize, style.lineHeight) + Math.max(4, Math.round(style.itemSpacing * 0.75))
  }

  private _clearButtonRect(origin: Offset = this.globalOffset): { x: number; y: number; w: number; h: number } | null {
    if (!this._showClearButton()) return null
    const style = this._inputStyle()
    const sbWidth = this._scrollbarStyle().gutterSize
    const size = Math.max(style.fontSize, style.lineHeight)
    return {
      x: origin.x + this.size.width - sbWidth - style.padding - size,
      y: origin.y + style.padding,
      w: size,
      h: size,
    }
  }

  // 把一个逻辑行按宽度折成若干视觉行片段
  protected wrapIndent = 0
  protected preferredBreak(_text: string, _start: number, end: number) { return end }
  protected lineColors(_text: string): readonly {from:number;to:number;color:import('../theme/theme').Color}[] { return [] }
  protected get composingText() { return this._textInput.composing }
  protected get visualRows() { return this._getVLines().length }
  protected advanceTextCaret() {
    this._moveHorizontal('ArrowRight', false)
    this._editSession.refresh({ syncComposer: true, resetBlink: true })
  }
  protected handleTextKey(_e: KeyboardEvent, _state: () => TextEditSnapshot): boolean { return false }
  protected insertAtSelection(text: string, back = 0) {
    this._replaceSelection(text, 'keyboard', undefined, back)
  }

  private _wrapLine(logicLine: number, text: string): VLine[] {
    const maxW = this._innerW
    if (text === '') return [{ logicLine, startCol: 0, text: '' }]
    if (maxW <= 0) return [{ logicLine, startCol: 0, text }]

    const result: VLine[] = []
    if (this._measureText(text) <= maxW) return [{ logicLine, startCol: 0, text }]
    const boundaries = graphemeBoundaries(text)
    let start = 0
    while (start < boundaries.length - 1) {
      const startCol = boundaries[start]!
      let lo = start + 1, hi = boundaries.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (this._measureText(text.slice(startCol, boundaries[mid])) <= maxW - (start ? this.wrapIndent : 0)) lo = mid
        else hi = mid - 1
      }
      if (lo < boundaries.length - 1) {
        const end = this.preferredBreak(text, startCol, boundaries[lo]!)
        while (lo > start + 1 && boundaries[lo]! > end) lo--
      }
      result.push({ logicLine, startCol, text: text.slice(startCol, boundaries[lo]) })
      start = lo
    }
    return result
  }

  // 只失效单行折行缓存（按键修改当前行时用）
  private _invalidateLine(line: number): void {
    this._lineWraps[line] = null
    this._vlines = []
    this._vlinesCompositionKey = ''
  }

  // 失效所有折行缓存（宽度变化、整体赋值、换行/删行时用）
  private _invalidateAllLines(): void {
    this._lineWraps = []
    this._vlines = []
    this._vlinesCompositionKey = ''
  }

  private _getVLines(): VLine[] {
    const w = this._innerW
    const compositionKey = this._compositionLayoutKey()
    if (this._vlines.length > 0 && this._vlinesWidth === w && this._vlinesCompositionKey === compositionKey) return this._vlines
    // 宽度变化时清空所有行缓存
    if (this._vlinesWidth !== w) this._lineWraps = []
    this._vlinesWidth = w
    this._vlinesCompositionKey = compositionKey
    this._vlines = []
    this._lineStartFlat = []
    let flat = 0
    const previewRange = this._textInput.composing && this._textInput.compositionText ? this._compositionRange : null
    for (let i = 0; i < this._lines.length; i++) {
      this._lineStartFlat[i] = flat
      flat += (this._lines[i]?.length ?? 0) + 1
      if (previewRange && i >= previewRange.start.line && i <= previewRange.end.line && i !== this._cursor.line) continue
      const layoutText = this._lineTextForLayout(i)
      let segs: VLine[] | null | undefined
      if (this._isCompositionLine(i)) {
        segs = this._wrapLine(i, layoutText)
      } else {
        segs = this._lineWraps[i]
        if (!segs) {
          segs = this._wrapLine(i, layoutText)
          this._lineWraps[i] = segs
        }
      }
      for (const seg of segs) {
        this._vlines.push(seg)
      }
    }
    return this._vlines
  }

  // 逻辑光标 → 视觉行索引
  private _cursorToVLine(cursor: CursorPos): number {
    const vlines = this._getVLines()
    let best = 0
    const cursorCol = this._visualCursorCol(cursor)
    for (let vi = 0; vi < vlines.length; vi++) {
      const vl = vlines[vi]!
      if (vl.logicLine !== cursor.line) continue
      best = vi
      const end = vl.startCol + vl.text.length
      // A soft wrap shares one offset between the previous end and next start.
      if (cursorCol < end || (cursor.atWrapEnd && cursorCol === end) || vlines[vi + 1]?.logicLine !== cursor.line) break
    }
    return best
  }

  private _clampCursor(): void {
    const line = Math.max(0, Math.min(this._lines.length - 1, this._cursor.line))
    const col = snapColumnToGraphemeBoundary(this._lines[line]!, this._cursor.col)
    this._cursor = { line, col }
  }

  private _scrollToCursor(): void {
    this._manualScroll = false
    const lh = this._lineHeight
    const vi = this._cursorToVLine(this._cursor)
    const cursorY = vi * lh
    if (cursorY - this._scrollY < 0) this._scrollY = cursorY
    if (cursorY + lh - this._scrollY > this._viewH) this._scrollY = cursorY + lh - this._viewH
    this._clampScrollY()
  }

  private _clampScrollY(): void {
    this._scrollY = Math.max(0, Math.min(this._maxScrollY, this._scrollY))
  }

  private _hitPos(localX: number, localY: number): CursorPos {
    const lh = this._lineHeight
    const vlines = this._getVLines()
    const vi = Math.max(0, Math.min(vlines.length - 1, Math.floor((localY + this._scrollY) / lh)))
    const vl = vlines[vi]!
    return this._positionOnLine(vl, localX)
  }

  private _positionOnLine(vl: VLine, x: number): CursorPos {
    const line = vl.logicLine
    const col = vl.startCol + this._hitGrapheme(vl.text, x - (vl.startCol ? this.wrapIndent : 0)).caret
    return col === vl.startCol + vl.text.length && col < this._lines[line]!.length
      ? { line, col, atWrapEnd: true }
      : { line, col }
  }

  private _adjacentPosition(right: boolean): CursorPos {
    const { line, col } = this._cursor
    const text = this._lines[line]!
    if (right && col === text.length && line + 1 < this._lines.length) return { line: line + 1, col: 0 }
    if (!right && col === 0 && line > 0) return { line: line - 1, col: this._lines[line - 1]!.length }
    return { line, col: right ? nextGraphemeBoundary(text, col) : previousGraphemeBoundary(text, col) }
  }

  private _moveHorizontal(key: string, extend: boolean): void {
    if (key === 'Home' || key === 'End') {
      const row = this._getVLines()[this._cursorToVLine(this._cursor)]!
      this._cursor = this._positionOnLine(row, key === 'Home' ? 0 : Infinity)
    } else {
      const right = key === 'ArrowRight'
      this._cursor = !extend && this._selection.hasRange
        ? this._posFromFlat(right ? this._selection.end : this._selection.start)
        : this._adjacentPosition(right)
    }
    if (extend) this._selection.extendRange(this._flatOffset(this._cursor))
    else this._collapseSelectionAtCursor()
  }

  private _moveVertical(delta: -1 | 1, extend: boolean): void {
    const lines = this._getVLines()
    const index = this._cursorToVLine(this._cursor)
    const current = lines[index]!
    const x = this._cursor.preferredX ?? (current.startCol ? this.wrapIndent : 0) + this._measureText(current.text.slice(0, this._cursor.col - current.startCol))
    const target = lines[index + delta]
    const next = target ? this._positionOnLine(target, x)
      : this._positionOnLine(current, delta < 0 ? 0 : Infinity)
    this._cursor = { ...next, preferredX: x }
    if (extend) this._selection.extendRange(this._flatOffset(next))
    else this._collapseSelectionAtCursor()
  }

  private _hitCharacterPos(localX: number, localY: number): CursorPos | null {
    if (localY < 0 || localY >= this._viewH) return null
    const vlines = this._getVLines()
    if (vlines.length === 0) return null
    const visualLine = Math.floor((localY + this._scrollY) / this._lineHeight)
    if (visualLine < 0 || visualLine >= vlines.length) return null
    const line = vlines[visualLine]!
    const { character } = this._hitGrapheme(line.text, localX - (line.startCol ? this.wrapIndent : 0))
    return character === null ? null : { line: line.logicLine, col: line.startCol + character }
  }

  private _hitGrapheme(text: string, x: number) {
    return hitTestGrapheme(text, x, end => this._measureText(text.slice(0, end)))
  }

  private _selRange(): { start: CursorPos; end: CursorPos } | null {
    if (!this._selection.hasRange) return null
    return {
      start: this._posFromFlat(this._selection.start),
      end: this._posFromFlat(this._selection.end),
    }
  }

  private _flatOffset(pos: CursorPos): number {
    let offset = 0
    for (let i = 0; i < pos.line; i++) offset += (this._lines[i]?.length ?? 0) + 1
    return offset + pos.col
  }

  private _syncToComposer(): void {
    this._pendingNativeSelection = false
    // Keep ordinary editing line-sized. A cross-line selection must also be
    // available to the platform's copy, cut and text-replacement operations.
    const range = this._selRange()
    this._composerFirstLine = range?.start.line ?? this._cursor.line
    this._composerLastLine = range?.end.line ?? this._cursor.line
    const text = this._composerFirstLine === this._composerLastLine ? this._lines[this._composerFirstLine] ?? '' :
      this._lines.slice(this._composerFirstLine, this._composerLastLine + 1).join('\n')
    if (!range) {
      this._textInput.setComposerLineMode(text, this._cursor.col)
      return
    }
    const start = range.start.col, end = start + this._selection.end - this._selection.start
    const cursor = this._cursor.line === range.start.line && this._cursor.col === start ? start : end
    this._textInput.setComposerLineMode(text, cursor)
    this._textInput.setSelection(start, end, {cursorPos:cursor, syncComposer:true})
  }

  private _restoreReadOnlyLine(): void {
    if (!this._textInput.hasSession) return
    this._syncToComposer()
  }

  private _isCompositionLine(line: number): boolean {
    return this._textInput.composing && this._textInput.compositionText.length > 0 && line === this._cursor.line
  }

  private _compositionLayoutKey(): string {
    if (!this._textInput.composing || this._textInput.compositionText.length === 0) return ''
    return `${this._cursor.line}:${this._cursor.col}:${this._textInput.compositionText}`
  }

  private _lineTextForLayout(line: number): string {
    const value = this._lines[line] ?? ''
    if (!this._isCompositionLine(line)) return value
    const start = this._compositionRange?.start ?? this._cursor
    const end = this._compositionRange?.end ?? this._cursor
    return this._lines[start.line]!.slice(0,start.col) + this._textInput.compositionText + this._lines[end.line]!.slice(end.col)
  }

  private _visualCursorCol(cursor: CursorPos): number {
    if (!this._isCompositionLine(cursor.line)) return cursor.col
    return (this._compositionRange?.start.col ?? cursor.col) + this._textInput.compositionText.length
  }

  private _updateTextareaPos(): void {
    if (!this._focused) return

    const inputStyle = this._inputStyle()
    const vlines = this._getVLines()
    const vi = this._cursorToVLine(this._cursor)
    const vline = vlines[vi]
    if (!vline) return

    const visualCol = this._visualCursorCol(this._cursor)
    const localCol = Math.max(0, Math.min(vline.text.length, visualCol - vline.startCol))
    const g = this.globalOffset
    this._textInput.updateComposerPosition(
      g.x + inputStyle.padding + (vline.startCol ? this.wrapIndent : 0) + this._measureText(vline.text.slice(0, localCol)),
      g.y + inputStyle.padding + vi * this._lineHeight - this._scrollY,
    )
  }

  private _caretGeometry(origin: Offset = this.globalOffset): { x: number; y: number; height: number } | null {
    const inputStyle = this._inputStyle()
    const vlines = this._getVLines()
    const vi = this._cursorToVLine(this._cursor)
    const vline = vlines[vi]
    if (!vline) return null
    const visualCol = this._visualCursorCol(this._cursor)
    const localCol = Math.max(0, Math.min(vline.text.length, visualCol - vline.startCol))
    return {
      x: origin.x + inputStyle.padding + (vline.startCol ? this.wrapIndent : 0) + this._measureText(vline.text.slice(0, localCol)),
      y: origin.y + inputStyle.padding + vi * this._lineHeight - this._scrollY + 2,
      height: this._lineHeight - 4,
    }
  }

  private _caretDirtyRect(): Rect {
    const caret = this._caretGeometry()
    if (!caret) {
      return { x: this.globalOffset.x, y: this.globalOffset.y, width: 1, height: 1 }
    }
    return fieldCaretBounds(caret.x, caret.y - 2, caret.height + 4, this._lastCaretDirtyRect)
  }

  private _invalidateCaret(): void {
    if (!this._focused || this.disabled) {
      if (this._lastCaretDirtyRect) {
        this.markNeedsTransientPaint(this._lastCaretDirtyRect)
        this._lastCaretDirtyRect = undefined
      }
      return
    }
    const next = this._caretDirtyRect()
    this.markNeedsTransientPaint(this._lastCaretDirtyRect ? unionRect(this._lastCaretDirtyRect, next) : next)
    this._lastCaretDirtyRect = next
  }

  private _collapseSelectionAtCursor(): void {
    this._selection.collapse(this._flatOffset(this._cursor))
  }

  private _flushNativeSelection(): void {
    if (!this._pendingNativeSelection || this._textInput.composing) return
    this._pendingNativeSelection = false
    this._textInput.syncSelectionFromComposer()
    const lineBase = this._flatOffset({ line: this._composerFirstLine, col: 0 })
    const anchor = this._textInput.selAnchor ?? this._textInput.cursorPos
    this._selection.setRange(lineBase + anchor, lineBase + this._textInput.cursorPos)
    this._cursor = this._posFromFlat(lineBase + this._textInput.cursorPos)
  }

  private _posFromFlat(flat: number): CursorPos {
    let remaining = flat
    for (let i = 0; i < this._lines.length; i++) {
      const len = this._lines[i]?.length ?? 0
      if (remaining <= len) return { line: i, col: remaining }
      remaining -= len + 1
    }
    const last = this._lines.length - 1
    return { line: last, col: this._lines[last]?.length ?? 0 }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    context = formFieldPaintContext(context, this.themeForLayoutMetrics(context.theme))
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w, height: h } = this.size
    const s = this._inputStyle()
    const sb = deriveScrollbarStyle(context.theme)
    const lh = this._lineHeight
    const fieldHeight = this._fieldHeight(s)
    const textColor = resolveFormFieldTextColor(s, this.disabled)
    const placeholderColor = resolveFormFieldPlaceholderColor(s, this.disabled)
    paintFormFieldShell(context, offset, w, fieldHeight, {
      focused: this._focused,
      hovered: this._hovered,
      disabled: this.disabled,
      status: this.status,
    })
    if (fieldHeight < h) this._paintCountFooter(context, offset, fieldHeight, s)
    if (this._viewH <= 0 || this._innerW <= 0) return

    const px = s.padding
    const sbW = sb.gutterSize  // 始终预留，与 _innerW 一致
    const clearRect = this._clearButtonRect(offset)
    if (clearRect) paintFieldActionIcon(context, clearRect, 'close', placeholderColor,
      this._hoveredClearButton ? 'hovered' : 'normal')
    dl.pushClip(x + px, y + px, this._innerW, fieldHeight - px * 2)

    const textX = x + px
    const baseY = y + px - this._scrollY
    const vlines = this._getVLines()
    const sel = this._focused && !this.disabled && !(this._textInput.composing && this._textInput.compositionText)
      ? this._selRange() : null
    const selSFlat = sel ? this._flatOffset(sel.start) : 0
    const selEFlat = sel ? this._flatOffset(sel.end) : 0

    for (let vi = 0; vi < vlines.length; vi++) {
      const vl = vlines[vi]!
      const lineY = baseY + vi * lh
      if (lineY + lh < y + px || lineY > y + fieldHeight - px) continue

      const { logicLine, startCol, text } = vl
      const textX = x + px + (startCol ? this.wrapIndent : 0)
      const isLastVLineOfLogic = vi === vlines.length - 1 || vlines[vi + 1]!.logicLine !== logicLine
      // 选区背景
      if (sel) {
        const lineBase = this._lineStartFlat[logicLine] ?? 0
        const vlStart = lineBase + startCol
        const vlEnd = vlStart + text.length
        const selectsBreak = isLastVLineOfLogic && selSFlat <= vlEnd && selEFlat > vlEnd
        if (selectsBreak || (vlStart < selEFlat && vlEnd > selSFlat)) {
          const selStart = Math.max(0, selSFlat - vlStart)
          const selEnd = Math.min(text.length, selEFlat - vlStart)
          const selX0 = textX + this._measureText(text.slice(0, selStart))
          const selX1 = textX + this._measureText(text.slice(0, selEnd))
          dl.fillRect(selX0, lineY, selX1 - selX0 + (selectsBreak ? 4 : 0), lh, s.selectionBg, 0)
        }
      }

      // 文字 + IME 组字
      const compositionStart = this._isCompositionLine(logicLine) ? this._compositionRange?.start.col ?? this._cursor.col : -1
      const compositionEnd = compositionStart >= 0 ? compositionStart + this._textInput.compositionText.length : -1
      if (compositionStart >= 0 && startCol < compositionEnd && startCol + text.length > compositionStart) {
        const localStart = Math.max(0, compositionStart - startCol)
        const localEnd = Math.min(text.length, compositionEnd - startCol)
        const before = text.slice(0, localStart)
        const composing = text.slice(localStart, localEnd)
        const after = text.slice(localEnd)
        const beforeW = this._measureText(before)
        const composingW = this._measureText(composing)
        if (before) dl.fillText(before, textX, lineY + lh / 2, textColor, s.fontSize, s.fontFamily, 'left', 'middle')
        if (composing) {
          dl.fillText(composing, textX + beforeW, lineY + lh / 2, s.compositionText, s.fontSize, s.fontFamily, 'left', 'middle')
          dl.line(textX + beforeW, lineY + lh - 3, textX + beforeW + composingW, lineY + lh - 3, s.focusedBorder, 1.5)
        }
        if (after) dl.fillText(after, textX + beforeW + composingW, lineY + lh / 2, textColor, s.fontSize, s.fontFamily, 'left', 'middle')
      } else if (text.length > 0) {
        const draw = (from: number, to: number, color: typeof textColor) => {
          if (to > from) dl.fillText(text.slice(from, to), textX + (from ? this._measureText(text.slice(0, from)) : 0),
            lineY + lh / 2, color, s.fontSize, s.fontFamily, 'left', 'middle')
        }
        let cursor = 0
        if (!this.disabled && compositionStart < 0) for (const token of this.lineColors(this._lines[logicLine]!)) {
          const from = Math.max(0, token.from - startCol), to = Math.min(text.length, token.to - startCol)
          if (to <= from) continue
          draw(cursor, from, textColor)
          draw(from, to, token.color)
          cursor = to
        }
        draw(cursor, text.length, textColor)
      }
    }

    // placeholder
    if (this._shouldPaintPlaceholder()) {
      dl.fillText(this.placeholder, textX, y + px + lh / 2, placeholderColor, s.fontSize, s.fontFamily, 'left', 'middle')
    }

    dl.popClip()

    // 垂直滚动条（始终在 popClip 之后绘制，不受 clip 影响）
    if (this._needsScrollbar) {
      paintVBar({
        dl,
        style: sb,
        trackX: x + w - sbW,
        trackY: y + px,
        trackW: sbW,
        trackH: fieldHeight - px * 2,
        viewSize: this._viewH,
        contentSize: this._totalContentH,
        scrollOffset: this._scrollY,
        state: this._scrollbarController.state,
      })
    }
  }

  private _paintCountFooter(context: PaintContext, offset: Offset, fieldHeight: number, style: TextInputStyleTokens): void {
    const dl = new DrawList(context)
    const length = this.value.length
    const count = this.maxLength === null ? `${length}` : `${length} / ${this.maxLength}`
    const width = Math.max(0, this.size.width - 2)
    const countWidth = Math.min(width, TextMeasurer.measureWidth(count, style.helperFontSize, style.fontFamily))
    const top = offset.y + fieldHeight + style.helperGap
    const centerY = top + style.helperLineHeight / 2
    if (countWidth > 0) {
      dl.pushClip(offset.x + 1 + width - countWidth, top, countWidth, style.helperLineHeight)
      dl.fillText(count, offset.x + 1 + width, centerY,
        this.disabled ? style.helperTextDisabled : style.helperText,
        style.helperFontSize, style.fontFamily, 'right', 'middle')
      dl.popClip()
    }
  }

  override performTransientPaint(context: PaintContext, offset: Offset): void {
    if (!this._focused || this.disabled || !this._textInput.cursorVisible) return
    const caret = this._caretGeometry(offset)
    if (!caret) return
    const dl = new DrawList(context)
    if (this._viewH <= 0 || this._innerW <= 0) return
    const style = this._inputStyle()
    const fieldHeight = this._fieldHeight(style)
    dl.pushClip(offset.x + style.padding, offset.y + style.padding, this._innerW, fieldHeight - style.padding * 2)
    const origin = this.globalOffset
    this._lastCaretDirtyRect = fieldCaretBounds(origin.x + (caret.x - offset.x),
      origin.y + (caret.y - offset.y) - 2, caret.height + 4, this._lastCaretDirtyRect)
    dl.line(caret.x, caret.y, caret.x, caret.y + caret.height, style.caretColor, 1.5)
    dl.popClip()
  }

  protected _inputStyle(): TextInputStyleTokens {
    return deriveTextInputStyle(this.themeForLayoutMetrics())
  }

  private _shouldPaintPlaceholder(): boolean {
    return this._lines.length === 1 &&
      this._lines[0] === '' &&
      this.placeholder.length > 0 &&
      (!this._textInput.composing || this._textInput.compositionText.length === 0)
  }

  private _scrollbarStyle(): ScrollbarStyleTokens {
    return deriveScrollbarStyle(this.themeForLayoutMetrics())
  }

  private _hitField(position: Offset): boolean {
    const g = this.globalOffset
    const fieldHeight = this._fieldHeight()
    return position.x >= g.x &&
      position.x <= g.x + this.size.width &&
      position.y >= g.y &&
      position.y <= g.y + fieldHeight
  }

  // ---- 焦点 ----

  private _focus(): void {
    if (this.disabled) return
    if (this._focused) return
    this._focused = true
    const currentLine = this._lines[this._cursor.line] ?? ''
    this._editSession.start({
      initialValue: currentLine,
      readOnly: this.readonly,
      syncComposerOnStart: true,
      refreshOnStart: true,
      onInput: lineValue => {
        if (this._textInput.composing) return
        if (this.readonly) { this._restoreReadOnlyLine(); return }
        this._applyLineValue(lineValue, 'input')
      },
      onCompositionStart: () => {
        if (this.readonly) return
        this._compositionRange = this._selRange()
      },
      onCompositionUpdate: (_compositionText, session) => {
        if (this.readonly) return
        this._invalidateLine(this._cursor.line)
        session.refresh()
      },
      onCompositionCancel: session => {
        this._compositionRange = null
        session.refresh({ syncComposer: true, resetBlink: true })
      },
      onCompositionEnd: (lineValue, session, committedText) => {
        this._compositionRange = null
        if (this.readonly || committedText === '') {
          session.refresh({ syncComposer: true, resetBlink: true })
          return
        }
        this._applyLineValue(lineValue, 'composition')
      },
      onKeyDown: (e, session) => {
        if (isImeCompositionKey(e) || this._textInput.composing) return
        this._flushNativeSelection()
        if (!this.readonly && this.handleTextKey(e, () => this._snapshot())) {
          e.preventDefault()
          return
        }
        const command = historyCommand(e)
        if (command) {
          e.preventDefault()
          if (!this.readonly) {
            const target = this._history.move(command)
            if (target) this._applyEdit(target, command)
          }
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          if (typeof window !== 'undefined' && FocusManager.instance.current === this) FocusManager.instance.clearFocusOf(this)
          else this._blur()
          return
        }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'Home' || e.key === 'End')) {
          e.preventDefault()
          const offset = e.key === 'Home' ? 0 : this.value.length
          this._cursor = this._posFromFlat(offset)
          if (e.shiftKey) this._selection.extendRange(offset)
          else this._selection.collapse(offset)
          session.refresh({ syncComposer: true, resetBlink: true })
          return
        }
        const plain = !e.ctrlKey && !e.metaKey && !e.altKey
        // Resolve navigation before the next edit, even when both arrive in one frame.
        if (plain && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
          e.preventDefault()
          this._moveHorizontal(e.key, e.shiftKey)
          session.refresh({ syncComposer: true, resetBlink: true })
          return
        }
        if ((e.key === 'Backspace' || e.key === 'Delete') && (plain || this._selection.hasRange)) {
          e.preventDefault()
          if (this.readonly) return
          const adjacent = this._selection.hasRange ? undefined : this._adjacentPosition(e.key === 'Delete')
          this._replaceSelection('', 'keyboard', adjacent)
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          if (!this.readonly) {
            this._replaceSelection('\n', 'keyboard')
          }
          return
        }
        const shortcut = (e.ctrlKey || e.metaKey) && !e.altKey ? e.key.toLowerCase() : ''
        if (shortcut === 'a') {
          e.preventDefault()
          const lastLine = this._lines.length - 1
          this._cursor = { line: lastLine, col: this._lines[lastLine]?.length ?? 0 }
          this._selection.setNormalizedRange(0, this.value.length)
          session.refresh({ syncComposer: true })
          return
        }
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && plain) {
          e.preventDefault()
          this._moveVertical(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey)
          session.refresh({ syncComposer: true, resetBlink: true })
          return
        }
        // Platform word/paragraph shortcuts can finish after keydown. Flush them before
        // any following command, even if the scheduled paint has not run yet.
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
        this._pendingNativeSelection = true
        session.defer(() => this._flushNativeSelection())
      },
      onPaste: event => {
        event.preventDefault()
        if (this.readonly) return
        const text = this._clipboardText(event)
        if (!text) return
        this._flushNativeSelection()
        this._replaceSelection(text, 'paste')
      },
    })
    this.markNeedsPaint()
    this._invalidateCaret()
  }

  private _snapshot(): TextEditSnapshot {
    return {
      value: this.value,
      selectionStart: this._selection.start,
      selectionEnd: this._selection.end,
      cursorPos: this._flatOffset(this._cursor),
      atWrapEnd: this._cursor.atWrapEnd,
    }
  }

  private _applyEdit(target: TextEditSnapshot, reason: TextAreaValueChangeReason): void {
    const before = this._snapshot()
    // Keep measured wraps for unchanged rows. Line numbers are part of each cached segment.
    const lines = target.value.split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] !== this._lines[i]) this._lineWraps[i] = null
    }
    this._lineWraps.length = lines.length
    this._lines = lines
    this._vlines = []
    this._cursor = this._posFromFlat(target.cursorPos)
    if (target.atWrapEnd) this._cursor.atWrapEnd = true
    const anchor = target.cursorPos === target.selectionStart ? target.selectionEnd : target.selectionStart
    this._selection.setRange(anchor, target.cursorPos)
    if (reason !== 'undo' && reason !== 'redo') {
      this._history.record(before, target, reason === 'input')
    }
    this._editSession.refresh({ syncComposer: true, resetBlink: true })
    if (before.value !== target.value) this._publishUserValueChange(before.value, reason)
  }

  private _applyLineValue(lineValue: string, reason: 'input' | 'composition'): void {
    const previousValue = this.value
    const line = this._composerFirstLine
    const lineBase = this._flatOffset({ line, col: 0 })
    this._textInput.syncSelectionFromComposer({ ignoreComposing: true })
    const next = [...this._lines]
    next.splice(line, this._composerLastLine - line + 1, lineValue)
    const result = limitTextEdit(previousValue, next.join('\n'),
      lineBase + this._textInput.selStart, lineBase + this._textInput.selEnd, this.maxLength)
    this._applyEdit({ ...result, cursorPos: result.selectionEnd }, reason)
  }

  private _replaceSelection(text: string, reason: 'keyboard' | 'paste', adjacent?: CursorPos, back = 0): void {
    const value = this.value
    const textToInsert = text.replace(/\r\n?/g, '\n')
    const caret = this._flatOffset(this._cursor)
    const other = adjacent ? this._flatOffset(adjacent) : caret
    const { start, end } = normalizeUtf16ScalarRange(value, {
      start: this._selection.hasRange ? this._selection.start : Math.min(caret, other),
      end: this._selection.hasRange ? this._selection.end : Math.max(caret, other),
    })
    const cursorFlat = start + Math.max(0, textToInsert.length - back)
    const result = limitTextEdit(value, value.slice(0, start) + textToInsert + value.slice(end),
      cursorFlat, cursorFlat, this.maxLength)
    this._applyEdit({ ...result, cursorPos: result.selectionEnd }, reason)
  }

  private _clipboardText(event: ClipboardEvent): string {
    return event.clipboardData?.getData('text/plain')
      ?? event.clipboardData?.getData('text')
      ?? ''
  }

  private _blur(): void {
    if (!this._focused) return
    this._focused = false
    this._history.breakGroup()
    this._pendingNativeSelection = false
    this._compositionRange = null
    this._dragging = false
    this._scrollbarController.reset()
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => { this._dragStartPosition = undefined },
      () => this._invalidateCaret(),
      () => this._clampScrollY(),
      () => this._editSession.end(),
      () => {
        if (!this.readonly) this.onCommit?.(this.value)
      },
      () => this._valueEditorEvents.emitBlur(),
      () => this.markNeedsPaint(),
    )
  }

  // ---- 指针事件 ----

  onPointerDown(e: PointerEvent): void {
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    if (!isPrimaryPointerButton(e)) return
    if (this.disabled || !this._hitField(e.position)) return
    if (pointInFormFieldRect(this._clearButtonRect(), e.position)) {
      this._hoveredClearButton = false
      this._clearValue()
      return
    }

    const scrollbarResult = this._scrollbarController.beginPointer(
      e.position,
      this._scrollbarGeometry(),
      pointerKey(e),
    )
    if (scrollbarResult.handled) {
      if (scrollbarResult.scrollOffset !== undefined) {
        this._setScrollbarOffset(scrollbarResult.scrollOffset)
      }
      if (scrollbarResult.dragStarted) this._pendingGesture.captureImmediately(e)
      if (scrollbarResult.stateChanged) this.markNeedsPaint()
      return
    }

    FocusManager.instance.setFocus(this)
    this._editSession.focusComposer()

    const padding = this._inputStyle().padding
    const localX = e.position.x - this.globalOffset.x - padding
    const localY = e.position.y - this.globalOffset.y - padding
    const pos = this._hitPos(localX, localY)
    this._cursor = pos
    this._selection.collapse(this._flatOffset(pos))
    this._textInput.setSelection(pos.col, pos.col, { cursorPos: pos.col, syncComposer: false })
    if (e.joinGestureArena) {
      this._resetPendingGesture()
      this._dragStartPosition = e.position
      this._pendingGesture.begin(e, this)
      this._dragging = false
    } else {
      this._dragging = true
    }
    this._lastDragX = e.position.x
    this._lastDragY = e.position.y
    this._editSession.refresh({ resetBlink: true, syncComposer: true })
  }

  onDoubleClick(position: Offset): void {
    if (this.disabled || !this._hitField(position)) return
    if (pointInFormFieldRect(this._clearButtonRect(), position)) return
    if (
      this._needsScrollbar &&
      position.x >= this.globalOffset.x + this.size.width - this._scrollbarStyle().gutterSize
    ) return

    const padding = this._inputStyle().padding
    const hit = this._hitCharacterPos(
      position.x - this.globalOffset.x - padding,
      position.y - this.globalOffset.y - padding,
    )
    if (!hit) return
    const line = this._lines[hit.line] ?? ''
    const range = resolveWordSelectionRange(line, hit.col)
    if (!range) return

    FocusManager.instance.setFocus(this)
    this._editSession.focusComposer()
    this._resetPointerInteraction()
    this._cursor = { line: hit.line, col: range.end }
    const lineStart = this._flatOffset({ line: hit.line, col: 0 })
    this._selection.setNormalizedRange(lineStart + range.start, lineStart + range.end)
    this._syncToComposer()
    this._editSession.refresh({
      scrollToCursor: false,
      updateComposerPosition: true,
      resetBlink: true,
    })
    this.markNeedsPaint()
  }

  override cursorAt(position: Offset) {
    if (this.disabled) return this.inactiveCursor()
    if (!this._hitField(position)) return super.cursorAt(position)
    if (pointInFormFieldRect(this._clearButtonRect(), position)) return 'pointer'
    if (hitTestScrollbarGeometry(position, this._scrollbarGeometry())) return 'default'
    const origin = this.globalOffset
    const padding = this._inputStyle().padding
    const x = position.x - origin.x - padding
    const y = position.y - origin.y - padding
    return x >= 0 && x < this._innerW && y >= 0 && y < this._viewH ? 'text' : super.cursorAt(position)
  }

  onPointerMove(e: PointerEvent): void {
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    const wasHovered = this._hovered
    this._hovered = !this.disabled && this._hitField(e.position)
    const wasClearHovered = this._hoveredClearButton
    this._hoveredClearButton = this._hovered && pointInFormFieldRect(this._clearButtonRect(), e.position)
    const scrollbarHoverChanged = this._scrollbarController.updateHover(
      e.position,
      this._scrollbarGeometry(),
    )
    if (this._hovered !== wasHovered || wasClearHovered !== this._hoveredClearButton || scrollbarHoverChanged) this.markNeedsPaint()

    if (this._sbDragging) {
      const result = this._scrollbarController.updatePointer(
        e.position,
        this._scrollbarGeometry(),
        pointerKey(e),
      )
      if (result.scrollOffset !== undefined) this._setScrollbarOffset(result.scrollOffset)
      return
    }

    if (this._pendingGesture.isPending && !this._dragging) {
      this._resolveSelectionIntent(e.position)
    }

    if (this._dragging && this._focused) {
      if (e.position.x === this._lastDragX && e.position.y === this._lastDragY) return
      this._updateDragSelection(e.position)
    }
  }

  onPointerUp(e: PointerEvent): void {
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    if (!isPrimaryPointerButton(e)) return
    const shouldRefresh = this._dragging && this._focused
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => {
        if (shouldRefresh) {
          this._editSession.refresh({
            syncComposer: true,
            scrollToCursor: false,
            invalidate: false,
          })
        }
      },
      () => {
        this._dragging = false
        this._dragStartPosition = undefined
        const result = this._scrollbarController.endPointer(
          e.position,
          this._scrollbarGeometry(),
          pointerKey(e),
        )
        if (result.stateChanged) this.markNeedsPaint()
      },
    )
  }

  onPointerCancel(e: PointerEvent): void {
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => { this._hovered = this._hoveredClearButton = false },
      () => {
        this._dragging = false
        this._dragStartPosition = undefined
        this._scrollbarController.cancelPointer(pointerKey(e))
      },
      () => this.markNeedsPaint(),
    )
  }

  onPointerLeave(_e: PointerEvent): void {
    const scrollbarChanged = this._scrollbarController.clearHover()
    if (!this._hovered && !scrollbarChanged) return
    this._hoveredClearButton = false
    this._hovered = false
    this.markNeedsPaint()
  }

  acceptGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    if (!this._pendingGesture.accept(pointerId, pointerType)) return
    this._dragging = true
  }

  rejectGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    if (!this._pendingGesture.reject(pointerId, pointerType)) return
    this._dragging = false
    this._dragStartPosition = undefined
  }

  private _resolveSelectionIntent(position: Offset): void {
    if (!this._pendingGesture.isPending || !this._dragStartPosition) return
    const dx = position.x - this._dragStartPosition.x
    const dy = position.y - this._dragStartPosition.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_SLOP) return
    this._pendingGesture.resolve('accepted')
  }

  private _updateDragSelection(position: Offset): void {
    const padding = this._inputStyle().padding
    const localX = position.x - this.globalOffset.x - padding
    const localY = position.y - this.globalOffset.y - padding
    this._lastDragX = position.x
    this._lastDragY = position.y
    const pos = this._hitPos(localX, localY)
    this._cursor = pos
    this._selection.extendRange(this._flatOffset(pos))
    this._editSession.refresh()
  }

  private _resetPendingGesture(): void {
    this._pendingGesture.resetPending()
    this._dragStartPosition = undefined
  }

  private _resetPointerInteraction(): void {
    this._dragging = false
    this._scrollbarController.reset()
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => { this._dragStartPosition = undefined },
    )
  }

  protected override legacyWheelStep(): number { return this._lineHeight }

  override onWheel(e: WheelPointerEvent): boolean {
    if (this.disabled || !this._hitField(e.position)) return false
    if (e.deltaY === 0) return false
    if (!this._focused) return false
    if (this._maxScrollY <= 0) return true
    return this.scrollByWheel(e)
  }

  applyScroll(e: WheelPointerEvent): boolean {
    if (this.disabled || !this._focused) return false
    const nextScrollY = Math.max(0, Math.min(this._maxScrollY, this._scrollY + e.deltaY))
    if (nextScrollY === this._scrollY) return true
    this._manualScroll = true
    this._scrollY = nextScrollY
    this._editSession.refresh({ scrollToCursor: false })
    return true
  }

  dispose(): void {
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => this._blur(),
      () => {
        this._dragging = false
        this._scrollbarController.reset()
        this._dragStartPosition = undefined
      },
      () => this._history.clear(),
      () => this._textInput.dispose(),
      () => this._valueEditorEvents.dispose(),
      () => this._focusRegistration.release(),
      () => super.dispose(),
    )
  }

  private _clearValue(): void {
    if (!this._showClearButton()) return
    FocusManager.instance.setFocus(this)
    this._applyEdit({ value: '', selectionStart: 0, selectionEnd: 0, cursorPos: 0 }, 'clear')
  }

  private _publishUserValueChange(
    previousValue: string,
    reason: TextAreaValueChangeReason,
  ): void {
    const value = this.value
    runCleanupSteps([
      () => this.onChange?.(value),
      ...(
        value === previousValue
          ? []
          : [() => this._valueEditorEvents.emitValueChange({
              value,
              previousValue,
              reason,
            })]
      ),
    ])
  }
}

function normalizeMaxLength(value?: number | null): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(0, Math.floor(value))
}

function normalizeTextLength(value: string, maxLength: number | null): string {
  if (maxLength === null) return value
  return value.length <= maxLength ? value : value.slice(0, utf16ScalarBoundary(value, maxLength))
}
