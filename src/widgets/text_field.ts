import { paintSingleLineText } from '../rendering/text_painter'
import { isImeCompositionKey } from '../core/keyboard_event'
// TextBox: ImGui 风格文本输入框
// 支持光标定位、文字选中、鼠标拖选、键盘导航、IME

import { unionRect } from '../core/geometry'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { paintSingleLineEditableText, resolveSingleLineTextOriginX } from '../rendering/single_line_text_renderer'
import type { BoxConstraints, LayoutContext, Offset, Rect } from '../core/render_object'
import { constrainSize, RenderObject } from '../core/render_object'
import { runCleanupSteps } from '../core/disposable'
import { TextMeasurer } from '../core/text_measurer'
import { limitTextEdit, normalizeUtf16ScalarRange, utf16ScalarBoundary } from '../core/text_selection'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import {
  pointerKey,
  resolvePointerIdentity,
  type PointerIdentity,
} from '../gestures/pointer_identity'
import { FocusManager, FocusRegistration, type Focusable } from '../core/focus_manager'
import {
  resolveSingleLineEditableTextLayout,
  SingleLineTextInput,
} from '../core/single_line_text_input'
import { historyCommand, TextEditHistory, type TextEditSnapshot } from '../core/text_edit_history'
import { TextEditSession } from '../core/text_edit_session'
import { TextInputController } from '../core/text_input_controller'
import {
  deriveButtonStyle,
  deriveTextInputStyle,
  resolveBgColor,
  resolveTextColor,
  type TextInputStyleTokens,
} from '../theme/component_styles'
import {
  formFieldPaintContext,
  layoutFormFieldInlineContent, inlineUnitWidth, paintInlineUnit,
  paintFormFieldInlineDecorations,
  paintFieldActionIcon,
  fieldCaretBounds,
  paintFormFieldShell,
  pointInField,
  pointInFormFieldRect,
  resolveFormFieldPlaceholderColor,
  resolveFormFieldTextColor,
  type FormFieldRect,
  type FormFieldStatus,
  type FormFieldTextAlign,
} from './form_field_shell'
import { paintIconGlyph, type IconName } from './icon'
import { TooltipService } from './tooltip'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorBlurListener,
  type ValueEditorValueChangeListener,
} from './value_editor'

const DRAG_SLOP = 4

export type TextBoxEditSource = 'input' | 'composition' | 'paste' | 'keyboard'
export type TextBoxValueChangeReason = TextBoxEditSource | 'undo' | 'redo' | 'clear'
export type TextBoxGuideVisibility = 'always' | 'focused'

export interface TextBoxEditContext {
  readonly value: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly previousSelectionStart: number
  readonly previousSelectionEnd: number
  readonly source: TextBoxEditSource
}

export interface TextBoxEditResult {
  readonly value: string
  readonly selectionStart: number
  readonly selectionEnd: number
}

export interface TextBoxInputAdapter {
  /** Reject raw inserted text before single-line normalization (for example a pasted newline). */
  acceptInsertion?(text: string): boolean
  transform(value: string, context: TextBoxEditContext): TextBoxEditResult
  handleKeyDown?(event: KeyboardEvent, context: TextBoxEditContext): TextBoxEditResult | undefined
}

export interface TextBoxIconOptions {
  readonly name: IconName
  readonly size?: number
  readonly gap?: number
  readonly color?: import('../theme/theme').Color
  readonly onClick?: () => void
}
export type TextBoxIcon = IconName | TextBoxIconOptions

function fieldIcon(value?: TextBoxIcon): TextBoxIconOptions | undefined {
  return typeof value === 'string' ? { name: value } : value
}

export interface TextBoxAction {
  readonly key?: string
  readonly label?: string
  readonly icon?: IconName
  readonly tooltip?: string
  readonly disabled?: boolean
  readonly width?: number
  readonly onClick?: () => void
}

interface AppliedTextBoxEdit extends TextBoxEditResult {
  readonly changed: boolean
  readonly previousValue: string
}

type TextBoxPointerIntent = 'none' | 'selection' | 'action' | 'clear'

export class RenderTextBox extends RenderBox implements
  InteractiveRenderObject,
  Focusable,
  GestureArenaMember,
  ValueEditor<string, TextBoxValueChangeReason, undefined> {
  readonly supportsFieldUnit = true
  static override debugTypeName = 'RenderTextBox'
  readonly preventsPointerActivationOnAccept = true
  private _value: string
  private _textAlign: FormFieldTextAlign
  placeholder: string
  onChange?: (value: string) => void
  onSubmit?: (value: string) => void
  blurOnSubmit: boolean
  onBlur?: (value: string) => void
  onKeyDown?: (event: KeyboardEvent) => boolean | void
  password: boolean
  protected get secureInputSession(): boolean { return this.password }
  private _readonly: boolean
  private _disabled: boolean
  private _status: FormFieldStatus
  private _prefixIcon?: TextBoxIconOptions
  private _suffixIcon?: TextBoxIconOptions
  private _prefixText: string
  private _suffixText: string
  private _clearable: boolean
  private _maxLength: number | null
  private _trailingIcon: IconName | null
  private _onTrailingIconClick?: () => void
  private _actions: readonly TextBoxAction[]
  private _inputAdapter?: TextBoxInputAdapter
  private _guideText: string
  private _guideVisibility: TextBoxGuideVisibility

  private _focused = false
  private _hovered = false
  private _hoveredActionIndex = -1
  private _pressedActionIndex = -1
  private _activeActionIndex = -1
  private _pressedClearButton = false
  private _hoveredClearButton = false
  private _pointerIntent: TextBoxPointerIntent = 'none'
  private _affordancePointer?: PointerIdentity
  private readonly _focusRegistration = new FocusRegistration(this, () => !this.disabled)
  private _textInput = new TextInputController({ source: this, directionalSelection: true, onInvalidate: () => this._invalidateCaret() })
  private _singleLineInput = new SingleLineTextInput({
    controller: this._textInput,
    getFont: () => this._inputStyle(),
    getDisplayText: () => this._displayText(),
    getSourceText: () => this.value,
    measureText: text => this._measureText(text),
    getViewportWidth: () => this._inlineLayout().valueRect.w,
    getTextOrigin: () => {
      const textRect = this._inlineLayout()
      return {
        x: this._textOriginX(textRect.valueRect),
        y: textRect.valueRect.y,
      }
    },
  })
  private _editSession = new TextEditSession({
    controller: this._textInput,
    isActive: () => this._focused,
    syncSelectionFromComposer: opts => this._textInput.syncSelectionFromComposer(opts),
    scrollToCursor: () => this._singleLineInput.scrollToCursor(),
    updateComposerPosition: () => this._singleLineInput.updateComposerPosition(),
    invalidate: () => {
      this.markNeedsPaint()
      this._invalidateCaret()
    },
  })
  private _dragging = false     // 鼠标按下拖选中
  private readonly _pendingGesture = new PendingPointerGesture()
  private _dragStartPosition?: Offset
  private _lastDragPosition?: Offset
  private _lastCaretDirtyRect?: Rect
  private _caretColor?: TextInputStyleTokens['caretColor']
  private _applyingEditorValue = false
  private readonly _undoHistory = new TextEditHistory()
  private _compositionHistoryStart?: TextEditSnapshot
  private readonly _valueEditorEvents =
    new ValueEditorEventEmitter<string, TextBoxValueChangeReason, undefined>()

  constructor(opts: RenderBoxOptions & {
    value?: string
    textAlign?: FormFieldTextAlign
    placeholder?: string
    onChange?: (value: string) => void
    onSubmit?: (value: string) => void
    blurOnSubmit?: boolean
    onBlur?: (value: string) => void
    onKeyDown?: (event: KeyboardEvent) => boolean | void
    password?: boolean
    readonly?: boolean
    disabled?: boolean
    status?: FormFieldStatus
    prefixIcon?: TextBoxIcon
    suffixIcon?: TextBoxIcon
    prefixText?: string
    suffixText?: string
    clearable?: boolean
    maxLength?: number
    trailingIcon?: IconName
    onTrailingIconClick?: () => void
    actions?: readonly TextBoxAction[]
    inputAdapter?: TextBoxInputAdapter
    guideText?: string
    guideVisibility?: TextBoxGuideVisibility
  }) {
    super(opts)
    this._maxLength = normalizeMaxLength(opts.maxLength)
    this._value = normalizeTextLength(opts.value ?? '', this._maxLength)
    this._textAlign = opts.textAlign ?? 'left'
    this.placeholder = opts.placeholder ?? ''
    this.onChange = opts.onChange
    this.onSubmit = opts.onSubmit
    this.blurOnSubmit = opts.blurOnSubmit ?? true
    this.onBlur = opts.onBlur
    this.onKeyDown = opts.onKeyDown
    this.password = opts.password ?? false
    this._readonly = opts.readonly ?? false
    this._disabled = opts.disabled ?? false
    this._status = opts.status ?? 'default'
    this._prefixIcon = fieldIcon(opts.prefixIcon)
    this._suffixIcon = fieldIcon(opts.suffixIcon)
    this._prefixText = opts.prefixText ?? ''
    this._suffixText = opts.suffixText ?? ''
    this._clearable = opts.clearable ?? false
    this._trailingIcon = opts.trailingIcon ?? null
    this._onTrailingIconClick = opts.onTrailingIconClick
    this._actions = opts.actions ? [...opts.actions] : []
    this._inputAdapter = opts.inputAdapter
    this._guideText = opts.guideText ?? ''
    this._guideVisibility = opts.guideVisibility ?? 'always'
    this._focusRegistration.refresh()
  }

  shouldIgnoreKeyDown(event: KeyboardEvent): boolean {
    return isImeCompositionKey(event) || this._textInput.composing
  }

  get textAlign(): FormFieldTextAlign { return this._textAlign }
  set textAlign(value: FormFieldTextAlign) {
    if (value === this._textAlign) return
    this._textAlign = value
    this._refreshTextGeometry()
  }

  get value(): string { return this._value }
  set value(value: string) {
    value = normalizeTextLength(value, this._maxLength)
    if (!this._applyingEditorValue) this._clearEditHistory()
    if (this._value === value) return
    this._value = value
    // User edits sync the port and refresh after applying the adapter's final selection.
    if (this._applyingEditorValue || !this._focused) {
      this.markNeedsPaint()
      return
    }
    const input = this._textInput
    input.clampSelection(value.length)
    if (input.hasSession && (input.composerValue !== value || input.composing)) {
      input.setComposerValue(value)
      input.clearComposition()
      // Replacing host text moves its selection to the end. Restore the clamped range.
      const { selStart, selEnd, cursorPos } = input
      if (selStart !== value.length || selEnd !== value.length) {
        input.setSelection(selStart, selEnd, { cursorPos, syncComposer: true })
      }
    }
    this._refreshTextGeometry()
  }

  private _refreshTextGeometry(): void {
    if (this._focused && this._textInput.hasSession) this._editSession.refresh()
    else this.markNeedsPaint()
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
        this._clearActionInteraction()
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
      this._compositionHistoryStart = undefined
      this._clearActionInteraction()
      this._dragging = false
      this._pendingGesture.resolveTerminal(
        'rejected',
        () => {
          this._pointerIntent = 'none'
          this._affordancePointer = undefined
          this._dragStartPosition = undefined
          this._lastDragPosition = undefined
        },
        () => this._textInput.clearComposition(),
        () => {
          if (this._textInput.hasSession && this._textInput.composerValue !== this.value) {
            this._textInput.setComposerValue(this.value)
          }
        },
      )
    }
    this._refreshTextGeometry()
  }

  get status(): FormFieldStatus { return this._status }
  set status(status: FormFieldStatus) {
    if (this._status === status) return
    this._status = status
    this.markNeedsPaint()
  }

  get prefixIcon(): TextBoxIconOptions | undefined { return this._prefixIcon }
  set prefixIcon(value: TextBoxIcon | undefined) { this._setFieldIcon('prefix', value) }
  get suffixIcon(): TextBoxIconOptions | undefined { return this._suffixIcon }
  set suffixIcon(value: TextBoxIcon | undefined) { this._setFieldIcon('suffix', value) }

  private _setFieldIcon(side: 'prefix' | 'suffix', value?: TextBoxIcon): void {
    this._resetPointerInteraction()
    this._clearActionInteraction()
    if (side === 'prefix') this._prefixIcon = fieldIcon(value)
    else this._suffixIcon = fieldIcon(value)
    this.owner?.invalidateCursor(this)
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get prefixText(): string { return this._prefixText }
  set prefixText(prefixText: string) {
    if (this._prefixText === prefixText) return
    this._prefixText = prefixText
    this._refreshTextGeometry()
  }

  get suffixText(): string { return this._suffixText }
  set suffixText(suffixText: string) {
    if (this._suffixText === suffixText) return
    this._suffixText = suffixText
    this._refreshTextGeometry()
  }

  get clearable(): boolean { return this._clearable }
  set clearable(clearable: boolean) {
    if (this._clearable === clearable) return
    this._clearable = clearable
    this._refreshTextGeometry()
  }

  get maxLength(): number | null { return this._maxLength }
  set maxLength(maxLength: number | null) {
    const next = normalizeMaxLength(maxLength ?? undefined)
    if (this._maxLength === next) return
    this._maxLength = next
    this.value = this._value
    this.markNeedsPaint()
  }

  get trailingIcon(): IconName | null { return this._trailingIcon }
  set trailingIcon(trailingIcon: IconName | null) {
    if (this._trailingIcon === trailingIcon) return
    this._resetPointerInteraction()
    this._clearActionInteraction()
    this._trailingIcon = trailingIcon
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get onTrailingIconClick(): (() => void) | undefined { return this._onTrailingIconClick }
  set onTrailingIconClick(onTrailingIconClick: (() => void) | undefined) {
    this._onTrailingIconClick = onTrailingIconClick
  }

  get actions(): readonly TextBoxAction[] { return this._actions }
  set actions(actions: readonly TextBoxAction[]) {
    if (this._actions === actions) return
    this._resetPointerInteraction()
    this._clearActionInteraction()
    this._actions = [...actions]
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get inputAdapter(): TextBoxInputAdapter | undefined { return this._inputAdapter }
  set inputAdapter(inputAdapter: TextBoxInputAdapter | undefined) {
    if (this._inputAdapter === inputAdapter) return
    this._inputAdapter = inputAdapter
    this._clearEditHistory()
  }

  get guideText(): string { return this._guideText }
  set guideText(guideText: string) {
    if (this._guideText === guideText) return
    this._guideText = guideText
    if (this._textAlign === 'left') this.markNeedsPaint()
    else this._refreshTextGeometry()
  }

  get guideVisibility(): TextBoxGuideVisibility { return this._guideVisibility }
  set guideVisibility(guideVisibility: TextBoxGuideVisibility) {
    if (this._guideVisibility === guideVisibility) return
    this._guideVisibility = guideVisibility
    if (this._textAlign === 'left') this.markNeedsPaint()
    else this._refreshTextGeometry()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  get isFocused(): boolean { return this._focused }
  get isComposing(): boolean { return this._textInput.composing }
  focusIn(): void { this._focus() }
  focusOut(): void { this._blur() }

  getValue(): string { return this.value }
  setValue(value: string): void { this.value = value }
  subscribeValueChange(
    listener: ValueEditorValueChangeListener<string, TextBoxValueChangeReason, undefined>,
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

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = deriveTextInputStyle(context.theme)
    this.size = constrainSize(constraints, {
      width: constraints.maxWidth === Infinity ? 200 : constraints.maxWidth,
      height: style.height,
    })
    if (context.pass !== 'measure' && this._focused) {
      this._editSession.refreshLayout(!!this.parent)
    }
  }

  protected get frameless(): boolean { return false }

  performPaint(context: PaintContext, offset: Offset): void {
    context = formFieldPaintContext(context, this.themeForLayoutMetrics(context.theme))
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w } = this.size
    const s = deriveTextInputStyle(context.theme)
    const fieldHeight = this.size.height
    this._caretColor = s.caretColor
    const framed = !this.frameless || this._focused || this._hovered || this.status !== 'default' || context.theme.contrastMode === 'high'
    const shell = framed ? paintFormFieldShell(context, offset, w, fieldHeight, {
      readonly: this.readonly,
      focused: this._focused,
      hovered: this._hovered,
      disabled: this.disabled,
      status: this.status,
    }, dl) : undefined
    paintInlineUnit(context, dl, this, offset, w, fieldHeight, this.disabled, shell?.borderWidth ?? 0)
    const layout = this._inlineLayout(offset)
    paintFormFieldInlineDecorations(context, layout, {
      trailingIcon: this._showFieldLock() ? 'lock' : undefined,
      clearState: this._pressedClearButton ? 'pressed' : this._hoveredClearButton ? 'hovered' : 'normal',
      prefixText: this.prefixText,
      suffixText: this.suffixText,
      showClearButton: this._showClearButton(),
      disabled: this.disabled,
    })
    this.paintLeadingContent(context, layout.leadingRect)
    if (this._prefixIcon && layout.prefixIconRect) {
      this._paintFieldIcon(context, layout.prefixIconRect, this._prefixIcon, this._actionCount())
    }
    if (this._suffixIcon && layout.suffixIconRect) {
      this._paintFieldIcon(context, layout.suffixIconRect, this._suffixIcon, this._actionCount() + 1)
    }
    if (layout.clearRect && layout.trailingRect) {
      const divider = (layout.clearRect.x + layout.clearRect.w + layout.trailingRect.x) / 2
      dl.line(divider, y + fieldHeight * .26, divider, y + fieldHeight * .74, context.theme.borderSubtle, 1)
    }
    this._paintActions(context, layout.trailingRect)

    dl.pushClip(layout.valueRect.x, y + 2, layout.valueRect.w, Math.max(0, fieldHeight - 4))

    const displayValue = this._displayText()
    const guideText = this._visibleGuideText()
    const placeholder = !displayValue && !guideText ? this.placeholder : undefined
    // Fit static compound values without changing the editor's text, IME or caret offsets.
    if (!this._focused && !this._textInput.composing && !this.secureInputSession &&
        (layout.trailingRect || this._inputAdapter || (this.parent && 'isFieldHost' in this.parent))) {
      const { x, y, w, h } = layout.valueRect
      const typed = displayValue || (guideText ? '' : this.placeholder)
      const start = this._textAlign === 'left' ? x : this._textOriginX(layout.valueRect, this._measureText(typed))
      const result = paintSingleLineText(dl, {
        text: typed, x: start, y: y + h / 2, maxWidth: w,
        color: displayValue ? resolveFormFieldTextColor(s, this.disabled) : resolveFormFieldPlaceholderColor(s, this.disabled),
        fontSize: s.fontSize, fontFamily: s.fontFamily,
      })
      if (guideText && result.text === displayValue) {
        paintSingleLineText(dl, { text: guideText, x: start + result.width, y: y + h / 2, maxWidth: w - result.width,
          color: resolveFormFieldPlaceholderColor(s, this.disabled), fontSize: s.fontSize, fontFamily: s.fontFamily })
      }
      dl.popClip()
      return
    }
    // The placeholder has its own width and never contributes to the caret position.
    const textX = this._textAlign === 'left' ? layout.valueRect.x - this._textInput.scrollX
      : placeholder && !this._textInput.compositionText
        ? this._textOriginX(layout.valueRect, this._measureText(placeholder))
        : this._textSlot(layout.valueRect)
    const endX = paintSingleLineEditableText({
      dl,
      controller: this._textInput,
      displayText: displayValue,
      measureText: text => this._measureText(text),
      fontSize: s.fontSize,
      fontFamily: s.fontFamily,
      textX,
      textY: layout.valueRect.y + layout.valueRect.h / 2,
      lineTop: y + 4,
      lineBottom: y + fieldHeight - 4,
      textColor: resolveFormFieldTextColor(s, this.disabled),
      selectionBg: s.selectionBg,
      caretColor: s.caretColor,
      compositionTextColor: s.compositionText,
      compositionUnderlineColor: s.focusedBorder,
      placeholder,
      placeholderColor: resolveFormFieldPlaceholderColor(s, this.disabled),
      showSelection: this._focused && !this.disabled,
      showCaret: false,
    })
    if (guideText.length > 0 && !this._textInput.composing) {
      dl.fillText(
        guideText,
        endX,
        layout.valueRect.y + layout.valueRect.h / 2,
        resolveFormFieldPlaceholderColor(s, this.disabled),
        s.fontSize,
        s.fontFamily,
        'left',
        'middle',
      )
    }

    dl.popClip()
  }

  override performTransientPaint(context: PaintContext, offset: Offset): void {
    if (!this._focused || this.disabled || !this._textInput.cursorVisible) return
    const dl = new DrawList(context)
    const style = this._inputStyle()
    const fieldHeight = this.size.height
    const { valueRect } = this._inlineLayout(offset)
    if (fieldHeight <= 8 || valueRect.w <= 0 || valueRect.h <= 0) return
    const caretX = this._caretX(valueRect)
    const origin = this.globalOffset
    this._lastCaretDirtyRect = fieldCaretBounds(origin.x + (caretX - offset.x), origin.y + 2,
      fieldHeight, this._lastCaretDirtyRect)
    dl.pushClip(valueRect.x, offset.y + 2, valueRect.w, fieldHeight - 4)
    dl.line(caretX, offset.y + 4, caretX, offset.y + fieldHeight - 4, this._caretColor ?? style.caretColor, 1.5)
    dl.popClip()
  }

  private _displayText(): string {
    return this.password ? '•'.repeat(this.value.length) : this.value
  }

  private _measureText(text: string): number {
    const style = this._inputStyle()
    return TextMeasurer.measureWidth(text, style.fontSize, style.fontFamily)
  }

  private _visibleGuideText(): string {
    if (this.password || this._guideText.length === 0) return ''
    if (this._guideVisibility === 'focused' && !this._focused) return ''
    return this._guideText
  }

  private _textSlot(rect: FormFieldRect) {
    // Guide characters follow the value but are excluded from selection and IME offsets.
    const guide = this._textInput.composing ? '' : this._visibleGuideText()
    const contentWidth = guide ? Math.max(0, rect.w - this._measureText(guide)) : rect.w
    return { contentX: rect.x, contentWidth, align: this._textAlign }
  }

  private _textOriginX(rect: FormFieldRect, textWidth?: number): number {
    if (this._textAlign === 'left') return rect.x
    if (textWidth === undefined) {
      const displayText = this._displayText()
      textWidth = this._textInput.composing
        ? resolveSingleLineEditableTextLayout({
            controller: this._textInput, displayText, measureText: text => this._measureText(text),
          }).totalWidth
        : this._measureText(displayText)
    }
    return resolveSingleLineTextOriginX({ ...this._textSlot(rect), textWidth })
  }

  private _caretX(valueRect: FormFieldRect): number {
    const { caretOffset, totalWidth } = resolveSingleLineEditableTextLayout({
      font: this._inputStyle(),
      controller: this._textInput,
      displayText: this._displayText(),
      measureText: text => this._measureText(text),
    })
    return this._textOriginX(valueRect, totalWidth) - this._textInput.scrollX + caretOffset
  }

  private _caretDirtyRect(): Rect {
    const caretX = this._caretX(this._inlineLayout().valueRect)
    return fieldCaretBounds(caretX, this.globalOffset.y + 2, this.size.height, this._lastCaretDirtyRect)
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

  protected _inlineLayout(offset: Offset = this.globalOffset) {
    const style = this._inputStyle()
    const fieldHeight = this.size.height
    return layoutFormFieldInlineContent(style, offset, this.size.width - inlineUnitWidth(this, this.size.width), fieldHeight, {
      reserveLeadingWidth: this.leadingContentWidth(style, fieldHeight),
      prefixIcon: this._prefixIcon,
      suffixIcon: this._suffixIcon,
      prefixText: this.prefixText,
      suffixText: this.suffixText,
      showClearButton: this._showClearButton(),
      reserveTrailingWidth: this._showFieldLock() ? style.fontSize : this._actionsWidth(style, fieldHeight),
    })
  }

  protected leadingContentWidth(_style: TextInputStyleTokens, _fieldHeight: number): number {
    return 0
  }

  protected paintLeadingContent(_context: PaintContext, _rect: FormFieldRect | null): void {}

  private _showFieldLock(): boolean {
    return this.readonly && !this.disabled && !this._hasActions() && !!this.parent && 'isFieldHost' in this.parent
  }

  private _showClearButton(): boolean {
    return this.clearable && !this.disabled && !this.readonly && this.value.length > 0
  }

  private _hasActions(): boolean {
    return this._actionCount() > 0
  }

  private _actionCount(): number {
    return this._actions.length + (this._trailingIcon ? 1 : 0)
  }

  private _actionAt(index: number): TextBoxAction | undefined {
    const side = index - this._actionCount()
    const field = side === 0 ? this._prefixIcon : side === 1 ? this._suffixIcon : undefined
    if (field?.onClick) return { icon: field.name, onClick: field.onClick }
    if (index >= 0 && index < this._actions.length) return this._actions[index]
    if (index === this._actions.length && this._trailingIcon) {
      return {
        key: '__legacy-trailing-icon__',
        icon: this._trailingIcon,
        onClick: this._onTrailingIconClick,
      }
    }
    return undefined
  }

  private _actionWidth(action: TextBoxAction, style: TextInputStyleTokens, fieldHeight: number): number {
    if (typeof action.width === 'number' && Number.isFinite(action.width)) {
      return Math.max(0, action.width)
    }
    const iconSize = action.icon ? Math.max(style.fontSize, fieldHeight - style.padding * 2) : 0
    const labelWidth = action.label
      ? TextMeasurer.measureWidth(action.label, style.fontSize, style.fontFamily)
      : 0
    const gap = action.icon && action.label ? Math.max(3, Math.round(style.itemSpacing * 0.6)) : 0
    if (!action.label) return Math.max(iconSize, style.fontSize)
    return Math.max(style.fontSize, iconSize + gap + labelWidth + Math.max(8, style.padding))
  }

  private _actionsWidth(style: TextInputStyleTokens, fieldHeight: number): number {
    let width = 0
    for (let index = 0; index < this._actionCount(); index += 1) {
      const action = this._actionAt(index)
      if (action) width += this._actionWidth(action, style, fieldHeight)
    }
    return width
  }

  private _actionRects(
    trailingRect = this._inlineLayout().trailingRect,
    style = this._inputStyle(),
  ): FormFieldRect[] {
    if (!trailingRect) return []
    const rects: FormFieldRect[] = []
    let x = trailingRect.x
    for (let index = 0; index < this._actionCount(); index += 1) {
      const action = this._actionAt(index)
      if (!action) continue
      const width = Math.min(this._actionWidth(action, style, this.size.height), Math.max(0, trailingRect.x + trailingRect.w - x))
      rects.push({ x, y: trailingRect.y, w: width, h: trailingRect.h })
      x += width
    }
    return rects
  }

  private _paintFieldIcon(context: PaintContext, rect: FormFieldRect, icon: TextBoxIconOptions, index: number): void {
    const style = deriveTextInputStyle(context.theme)
    const color = this.disabled ? style.textDisabled : icon.color ?? style.placeholderText
    const state = this.disabled ? 'disabled' : this._pressedActionIndex === index ? 'pressed'
      : this._hoveredActionIndex === index ? 'hovered' : 'normal'
    paintFieldActionIcon(context, rect, icon.name, color, state, rect.w)
  }

  private _actionIndexAt(position: Offset, layout = this._inlineLayout()): number {
    if (this._prefixIcon?.onClick && pointInFormFieldRect(layout.prefixIconRect ?? null, position)) return this._actionCount()
    if (this._suffixIcon?.onClick && pointInFormFieldRect(layout.suffixIconRect ?? null, position)) return this._actionCount() + 1
    const trailingRect = layout.trailingRect
    if (!trailingRect) return -1
    const rects = this._actionRects(trailingRect)
    for (const [index, rect] of rects.entries()) {
      if (pointInFormFieldRect(rect, position)) return index
    }
    return -1
  }

  private _paintActions(context: PaintContext, trailingRect: FormFieldRect | null): void {
    if (!trailingRect || !this._hasActions()) return
    const dl = new DrawList(context)
    const inputStyle = deriveTextInputStyle(context.theme)
    const buttonStyle = deriveButtonStyle(context.theme, 'text')
    const rects = this._actionRects(trailingRect, inputStyle)
    for (const [index, rect] of rects.entries()) {
      const action = this._actionAt(index)
      if (!action || rect.w <= 0) continue
      const disabled = this.disabled || action.disabled
      const state = disabled
        ? 'disabled'
        : this._pressedActionIndex === index
          ? 'pressed'
          : this._hoveredActionIndex === index
            ? 'hovered'
            : 'normal'
      const background = resolveBgColor(buttonStyle, state)
      const color = resolveTextColor(buttonStyle, disabled ? 'disabled' : 'normal')
      if (action.icon && !action.label) {
        paintFieldActionIcon(context, rect, action.icon, disabled ? inputStyle.textDisabled : inputStyle.placeholderText, state)
        continue
      }
      if (background.a > 0) dl.fillRect(rect.x, rect.y, rect.w, rect.h, background, inputStyle.borderRadius)
      const iconSize = action.icon ? Math.min(rect.w, rect.h, inputStyle.fontSize + 2) : 0
      const labelWidth = action.label
        ? TextMeasurer.measureWidth(action.label, inputStyle.fontSize, inputStyle.fontFamily)
        : 0
      const gap = action.icon && action.label ? Math.max(3, Math.round(inputStyle.itemSpacing * 0.6)) : 0
      const contentWidth = iconSize + gap + labelWidth
      let contentX = rect.x + Math.max(0, (rect.w - contentWidth) / 2)
      if (action.icon) {
        paintIconGlyph(context, {
          name: action.icon,
          x: contentX,
          y: rect.y + (rect.h - iconSize) / 2,
          size: iconSize,
          color,
        })
        contentX += iconSize + gap
      }
      if (action.label) {
        const maxWidth = rect.x + rect.w - contentX
        const centerY = rect.y + rect.h / 2
        if (labelWidth <= maxWidth) {
          dl.fillText(action.label, contentX, centerY, color, inputStyle.fontSize, inputStyle.fontFamily, 'left', 'middle')
        } else {
          paintSingleLineText(dl, { text: action.label, x: contentX, y: centerY, maxWidth, color,
            fontSize: inputStyle.fontSize, fontFamily: inputStyle.fontFamily })
        }
      }
    }
  }

  private _inputStyle(): TextInputStyleTokens {
    return deriveTextInputStyle(this.themeForLayoutMetrics())
  }

  private _applyEditorValue(
    value: string,
    selectionStart: number,
    selectionEnd: number,
    source: TextBoxEditSource,
    historyBefore: TextEditSnapshot = this._editSnapshot(),
  ): AppliedTextBoxEdit {
    const limited = limitTextEdit(this.value, value, selectionStart, selectionEnd, this.maxLength)
    value = limited.value
    selectionStart = limited.selectionStart
    selectionEnd = limited.selectionEnd
    const context: TextBoxEditContext = {
      value: this.value,
      selectionStart,
      selectionEnd,
      previousSelectionStart: historyBefore.selectionStart,
      previousSelectionEnd: historyBefore.selectionEnd,
      source,
    }
    const adapted = this._inputAdapter?.transform(value, context) ?? {
      value,
      selectionStart,
      selectionEnd,
    }
    return this._setEditorResult(adapted, historyBefore, source === 'input' && !this._inputAdapter)
  }

  private _setEditorResult(
    result: TextBoxEditResult,
    historyBefore?: TextEditSnapshot,
    typing = false,
    cursorPos = result.selectionEnd,
  ): AppliedTextBoxEdit {
    const previousValue = this.value
    const value = normalizeTextLength(result.value, this.maxLength)
    const { start: selectionStart, end: selectionEnd } = normalizeUtf16ScalarRange(value, {
      start: clampTextIndex(result.selectionStart, value.length),
      end: clampTextIndex(result.selectionEnd, value.length),
    })
    this._applyingEditorValue = true
    try {
      this.value = value
    } finally {
      this._applyingEditorValue = false
    }
    if (this._focused) {
      if (this._textInput.composerValue !== value) this._textInput.setComposerValue(value)
      this._textInput.setSelection(selectionStart, selectionEnd, {
        cursorPos: cursorPos === selectionStart ? selectionStart : selectionEnd,
        syncComposer: true,
      })
    }
    const changed = previousValue !== value
    if (changed && !this.secureInputSession && historyBefore) {
      this._undoHistory.record(historyBefore, this._editSnapshot(), typing)
    }
    return { value, selectionStart, selectionEnd, changed, previousValue }
  }

  private _handleAdapterKeyDown(event: KeyboardEvent): boolean {
    if (!this._inputAdapter?.handleKeyDown || this.readonly || this._textInput.composing) return false
    this._textInput.syncSelectionFromComposer({ ignoreComposing: true })
    const historyBefore = this._editSnapshot()
    const context: TextBoxEditContext = {
      value: this.value,
      selectionStart: this._textInput.selStart,
      selectionEnd: this._textInput.selEnd,
      previousSelectionStart: historyBefore.selectionStart,
      previousSelectionEnd: historyBefore.selectionEnd,
      source: 'keyboard',
    }
    const result = this._inputAdapter.handleKeyDown(event, context)
    if (!result) return false
    event.preventDefault()
    const applied = this._setEditorResult(result, historyBefore)
    this._publishUserValueChange(applied, 'keyboard')
    return true
  }

  private _handleHistoryKeyDown(event: KeyboardEvent): boolean {
    const command = historyCommand(event)
    if (!command) return false
    event.preventDefault()
    if (this.readonly || this.secureInputSession) return true
    const target = this._undoHistory.move(command)
    if (target) {
      const applied = this._setEditorResult(target, undefined, false, target.cursorPos)
      this._publishUserValueChange(applied, command)
    }
    return true
  }

  private _editSnapshot(): TextEditSnapshot {
    return {
      value: this.value,
      cursorPos: this._focused ? this._textInput.cursorPos : this.value.length,
      selectionStart: this._focused ? this._textInput.selStart : this.value.length,
      selectionEnd: this._focused ? this._textInput.selEnd : this.value.length,
    }
  }

  private _clearEditHistory(): void {
    this._undoHistory.clear()
    this._compositionHistoryStart = undefined
  }

  // ---- 焦点管理 ----

  private _focus(): void {
    if (this.disabled) return
    if (this._focused) return
    this._focused = true
    this._textInput.setScrollX(0)
    this._editSession.start({
      initialValue: this.value,
      secure: this.secureInputSession,
      initialSelection: {
        start: this.value.length,
        end: this.value.length,
        cursorPos: this.value.length,
      },
      refreshOnStart: true,
      readOnly: this.readonly,
      onInput: (value, session) => {
        if (this.readonly) {
          this._textInput.setComposerValue(this.value)
          this._textInput.setSelection(this._textInput.cursorPos, this._textInput.cursorPos, {
            cursorPos: this._textInput.cursorPos,
            syncComposer: true,
          })
          return
        }
        const historyBefore = this._editSnapshot()
        this._textInput.syncSelectionFromComposer()
        const applied = this._applyEditorValue(
          value,
          this._textInput.selStart,
          this._textInput.selEnd,
          'input',
          historyBefore,
        )
        this._publishUserValueChange(applied, 'input')
        session.refresh({ syncSelectionFromComposer: false })
      },
      onCompositionStart: () => {
        this._compositionHistoryStart = !this.secureInputSession && !this.readonly
          ? this._editSnapshot()
          : undefined
      },
      onCompositionUpdate: (_text, session) => {
        if (this.readonly) return
        session.refresh({ resetBlink: true })
      },
      onCompositionEnd: (value, session) => {
        if (this.readonly) {
          this._textInput.clearComposition()
          this._textInput.setComposerValue(this.value)
          this._compositionHistoryStart = undefined
          return
        }
        this._textInput.syncSelectionFromComposer()
        const applied = this._applyEditorValue(
          value,
          this._textInput.selStart,
          this._textInput.selEnd,
          'composition',
          this._compositionHistoryStart ?? this._editSnapshot(),
        )
        this._compositionHistoryStart = undefined
        this._publishUserValueChange(applied, 'composition')
        session.refresh({ syncSelectionFromComposer: false })
      },
      onPaste: (event, session) => {
        if (this.readonly) return
        const text = this._clipboardText(event)
        if (text.length === 0) return
        event.preventDefault()
        this._textInput.syncSelectionFromComposer()
        const applied = this._replaceSelectionWithText(text, 'paste')
        this._publishUserValueChange(applied, 'paste')
        session.refresh({
          syncSelectionFromComposer: false,
          scrollToCursor: true,
          updateComposerPosition: true,
          resetBlink: true,
        })
      },
      onKeyDown: (e, session) => {
        if (isImeCompositionKey(e) || this._textInput.composing) {
          return
        }
        // Web may already have handled the same event in the focus scope.
        if (!e.defaultPrevented && this.handleEditingKey(e)) return
        if (e.key === 'F8' && !e.ctrlKey && !e.metaKey && !e.altKey && !this.disabled) {
          const icon = e.shiftKey ? this._prefixIcon : this._suffixIcon
          if (icon?.onClick) {
            e.preventDefault()
            if (!e.repeat) icon.onClick()
            return
          }
        }
        if (this._handleHistoryKeyDown(e)) {
          session.refresh({ syncSelectionFromComposer: false, resetBlink: true })
        } else if (this._handleAdapterKeyDown(e)) {
          session.refresh({ syncSelectionFromComposer: false, resetBlink: true })
        } else if (e.key === 'Enter') {
          e.preventDefault()
          if (!this.readonly) this.onSubmit?.(this.value)
          if (this.shouldBlurOnSubmit()) {
            FocusManager.instance.clearFocusOf(this)
          } else {
            session.refresh({
              syncSelectionFromComposer: true,
              scrollToCursor: true,
              updateComposerPosition: true,
              resetBlink: true,
            })
          }
          if (!this.onSubmit) FocusManager.instance.dispatchUnhandledEnterFrom(this, e)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          FocusManager.instance.clearFocusOf(this)
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
          session.defer(() => {}, {
            syncSelectionFromComposer: true,
            scrollToCursor: false,
            updateComposerPosition: false,
          })
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && !this.secureInputSession && !this.readonly) {
          const before = this._editSnapshot()
          // Some hosts mutate the carrier on cut without delivering an input event.
          session.defer(() => {
            if (this.readonly || this._textInput.composing || this.value !== before.value) return
            this._textInput.syncSelectionFromComposer()
            if (this._textInput.composerValue === before.value) return
            const applied = this._applyEditorValue(this._textInput.composerValue,
              this._textInput.selStart, this._textInput.selEnd, 'keyboard', before)
            this._publishUserValueChange(applied, 'keyboard')
          })
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
          session.defer(() => {}, { syncSelectionFromComposer: true })
        } else {
          session.defer(() => {}, { syncSelectionFromComposer: true })
        }
      },
    })
    this.markNeedsPaint()
    this._invalidateCaret()
  }

  protected handleEditingKey(_event: KeyboardEvent): boolean { return false }

  protected shouldBlurOnSubmit(): boolean {
    return this.blurOnSubmit
  }

  private _blur(): void {
    if (!this._focused) return
    this._focused = false
    this._undoHistory.breakGroup()
    this._compositionHistoryStart = undefined
    this._clearActionInteraction()
    this._dragging = false
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => {
        this._pointerIntent = 'none'
        this._affordancePointer = undefined
        this._dragStartPosition = undefined
        this._lastDragPosition = undefined
      },
      () => this._invalidateCaret(),
      () => this._textInput.clearComposition(),
      () => this._textInput.setScrollX(0),
      () => this._editSession.end(),
      () => this.onBlur?.(this.value),
      () => this._valueEditorEvents.emitBlur(),
      () => this.markNeedsPaint(),
    )
  }

  private _replaceSelectionWithText(
    text: string,
    source: TextBoxEditSource = 'keyboard',
  ): AppliedTextBoxEdit {
    const { start, end } = normalizeUtf16ScalarRange(this.value, {
      start: this._textInput.selStart, end: this._textInput.selEnd,
    })
    if (this._inputAdapter?.acceptInsertion?.(text) === false) return { value: this.value, selectionStart: start, selectionEnd: end, changed: false, previousValue: this.value }
    const normalizedText = text.replace(/\r\n?/g, '\n').replace(/\n/g, ' ')
    const prefix = this.value.slice(0, start)
    const suffix = this.value.slice(end)
    const nextValue = prefix + normalizedText + suffix
    const cursorPos = prefix.length + normalizedText.length
    return this._applyEditorValue(nextValue, cursorPos, cursorPos, source)
  }

  private _clipboardText(event: ClipboardEvent): string {
    return event.clipboardData?.getData('text/plain')
      ?? event.clipboardData?.getData('text')
      ?? ''
  }

  // ---- 指针事件 ----

  onPointerDown(e: PointerEvent): void {
    if (this._affordancePointer && !this._ownsAffordancePointer(e)) {
      e.preventActivation?.()
      return
    }
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) {
      e.preventActivation?.()
      return
    }
    if (!isPrimaryPointerButton(e)) return
    if (this.disabled || !pointInField(this, e.position)) return
    const layout = this._inlineLayout()
    if (pointInFormFieldRect(layout.clearRect, e.position)) {
      e.preventActivation?.()
      FocusManager.instance.setFocus(this)
      this._editSession.focusComposer()
      this._beginAffordanceGesture(e, 'clear')
      return
    }
    const actionIndex = this._actionIndexAt(e.position, layout)
    if (actionIndex >= 0) {
      const action = this._actionAt(actionIndex)
      if (!action) return
      e.preventActivation?.()
      this._hoveredActionIndex = actionIndex
      if (!action.disabled) {
        FocusManager.instance.setFocus(this)
        this._editSession.focusComposer()
        this._beginAffordanceGesture(e, 'action', actionIndex)
      }
      this.markNeedsPaint()
      return
    }
    const entering = !this._focused
    // A focus-only guide moves centered and right-aligned values. Hit the pre-focus glyphs.
    const initialIndex = entering && this._textAlign !== 'left' && this._guideVisibility === 'focused' && this._guideText
      ? this._singleLineInput.hitCharIndexFromGlobal(e.position.x) : undefined
    FocusManager.instance.setFocus(this)
    this._editSession.focusComposer()

    // Initial focus reveals the end. Hit the text that was visible before the press.
    if (entering) this._textInput.setScrollX(0)
    const charIdx = initialIndex ?? this._singleLineInput.hitCharIndexFromGlobal(e.position.x)
    this._textInput.setSelection(charIdx, charIdx, { cursorPos: charIdx, syncComposer: false })
    this._pointerIntent = 'selection'
    if (e.joinGestureArena) {
      this._resetPendingGesture()
      this._dragStartPosition = e.position
      this._lastDragPosition = e.position
      this._pendingGesture.begin(e, this)
      this._dragging = false
    } else {
      this._dragging = true
    }
    this._textInput.setSelection(charIdx, charIdx, { cursorPos: charIdx, syncComposer: true })
    this._editSession.refresh({ resetBlink: true })
  }

  onDoubleClick(position: Offset): void {
    if (this.disabled || !pointInField(this, position)) return
    const layout = this._inlineLayout()
    if (pointInFormFieldRect(layout.clearRect, position)) return
    if (this._actionIndexAt(position) >= 0) return

    FocusManager.instance.setFocus(this)
    this._editSession.focusComposer()
    this._resetPointerInteraction()
    const range = this._singleLineInput.selectWordFromGlobal(position.x, {
      syncComposer: true,
      text: this.value,
    })
    if (!range) return
    this._editSession.refresh({
      scrollToCursor: false,
      updateComposerPosition: true,
      resetBlink: true,
    })
    this.markNeedsPaint()
  }

  override cursorAt(position: Offset) {
    if (this.disabled) return this.inactiveCursor()
    const layout = this._inlineLayout()
    if (pointInFormFieldRect(layout.clearRect, position)) return 'pointer'
    const index = this._actionIndexAt(position, layout)
    if (index >= 0) return this._actionAt(index)?.disabled ? 'not-allowed' : 'pointer'
    return pointInFormFieldRect(layout.valueRect, position) ? 'text' : super.cursorAt(position)
  }

  onPointerMove(e: PointerEvent): void {
    if (this._affordancePointer && !this._ownsAffordancePointer(e)) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    const wasHovered = this._hovered
    this._hovered = !this.disabled && pointInField(this, e.position)
    const layout = this._hovered ? this._inlineLayout() : null
    const clearHover = !!layout && pointInFormFieldRect(layout.clearRect, e.position)
    const clearChanged = clearHover !== this._hoveredClearButton
    this._hoveredClearButton = clearHover
    const hoveredActionIndex = layout ? this._actionIndexAt(e.position, layout) : -1
    const actionHoverChanged = hoveredActionIndex !== this._hoveredActionIndex
    if (actionHoverChanged) this._updateActionHover(hoveredActionIndex, e.position)
    else if (hoveredActionIndex >= 0 && this._actionAt(hoveredActionIndex)?.tooltip) {
      TooltipService.currentOrNull?.updatePos(e.position)
    }
    if (this._hovered !== wasHovered || actionHoverChanged || clearChanged) {
      this.markNeedsPaint()
    }

    if (this._pointerIntent === 'action') {
      const pressedIndex = hoveredActionIndex === this._activeActionIndex
        ? this._activeActionIndex
        : -1
      if (pressedIndex !== this._pressedActionIndex) {
        this._pressedActionIndex = pressedIndex
        this.markNeedsPaint()
      }
      return
    }
    if (this._pointerIntent === 'clear') {
      const pressed = clearHover
      if (pressed !== this._pressedClearButton) {
        this._pressedClearButton = pressed
        this.markNeedsPaint()
      }
      return
    }

    if (this._pendingGesture.isPending && !this._dragging) {
      this._lastDragPosition = e.position
      this._resolveSelectionIntent(e.position)
    }

    // 拖选
    if (this._dragging && this._focused) {
      this._singleLineInput.setSelectionFromGlobal(e.position.x, {
        extend: true,
        syncComposer: true,
      })
      this._editSession.refresh()
    }
  }

  onPointerUp(e: PointerEvent): void {
    if (this._affordancePointer && !this._ownsAffordancePointer(e)) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    if (!isPrimaryPointerButton(e)) return
    if (this._pointerIntent === 'action') {
      const pressedIndex = this._activeActionIndex
      const releasedIndex = this._actionIndexAt(e.position)
      const action = this._actionAt(pressedIndex)
      const shouldClick = pressedIndex === releasedIndex &&
        !!action &&
        !action.disabled &&
        !this.disabled
      this._pendingGesture.resolveTerminal(
        shouldClick ? 'accepted' : 'rejected',
        () => this._finishAffordanceGesture(releasedIndex, e.position),
        () => { if (shouldClick) action?.onClick?.() },
      )
      return
    }
    if (this._pointerIntent === 'clear') {
      const shouldClear = pointInFormFieldRect(this._inlineLayout().clearRect, e.position) &&
        this._showClearButton()
      this._pendingGesture.resolveTerminal(
        shouldClear ? 'accepted' : 'rejected',
        () => this._finishAffordanceGesture(-1, e.position),
        () => { if (shouldClear) this._clearValue() },
      )
      return
    }
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => {
        this._pointerIntent = 'none'
        this._dragging = false
        this._dragStartPosition = undefined
        this._lastDragPosition = undefined
      },
      () => this.markNeedsPaint(),
    )
  }

  onPointerCancel(e: PointerEvent): void {
    if (this._affordancePointer && !this._ownsAffordancePointer(e)) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => {
        this._hovered = false
        this._finishAffordanceGesture(-1, e.position)
      },
      () => {
        this._pointerIntent = 'none'
        this._dragging = false
        this._dragStartPosition = undefined
        this._lastDragPosition = undefined
      },
      () => this.markNeedsPaint(),
    )
  }

  onPointerLeave(e: PointerEvent): void {
    if (this._affordancePointer && !this._ownsAffordancePointer(e)) return
    if (this._pointerIntent === 'action' || this._pointerIntent === 'clear') {
      this._pendingGesture.resolveTerminal(
        'rejected',
        () => this._finishAffordanceGesture(-1, e.position),
      )
    }
    if (
      !this._hovered &&
      this._hoveredActionIndex < 0 &&
      this._pressedActionIndex < 0 &&
      !this._pressedClearButton
    ) return
    this._hovered = false
    this._clearActionInteraction()
    this.markNeedsPaint()
  }

  acceptGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    if (!this._pendingGesture.accept(pointerId, pointerType)) return
    if (this._pointerIntent === 'action' || this._pointerIntent === 'clear') return
    this._dragging = true
    if (this._lastDragPosition) this._updateDragSelection(this._lastDragPosition)
  }

  rejectGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    const intent = this._pointerIntent
    if (!this._pendingGesture.reject(pointerId, pointerType)) return
    if (intent === 'action' || intent === 'clear') {
      this._finishAffordanceGesture(-1)
      this.markNeedsPaint()
      return
    }
    this._pointerIntent = 'none'
    this._dragging = false
    this._dragStartPosition = undefined
    this._lastDragPosition = undefined
  }

  private _resolveSelectionIntent(position: Offset): void {
    if (!this._pendingGesture.isPending || !this._dragStartPosition) return
    const dx = position.x - this._dragStartPosition.x
    const dy = position.y - this._dragStartPosition.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_SLOP) return
    this._pendingGesture.resolve(Math.abs(dx) >= Math.abs(dy) ? 'accepted' : 'rejected')
  }

  private _updateDragSelection(position: Offset): void {
    this._singleLineInput.setSelectionFromGlobal(position.x, {
      extend: true,
      syncComposer: true,
    })
    this._editSession.refresh()
  }

  private _beginAffordanceGesture(
    event: PointerEvent,
    intent: 'action' | 'clear',
    actionIndex = -1,
  ): void {
    this._resetPendingGesture()
    this._pointerIntent = intent
    this._affordancePointer = resolvePointerIdentity(event)
    this._activeActionIndex = intent === 'action' ? actionIndex : -1
    this._pressedActionIndex = this._activeActionIndex
    this._pressedClearButton = intent === 'clear'
    this._pendingGesture.begin(event, this, { captureOnAccept: false })
    this.markNeedsPaint()
  }

  private _ownsAffordancePointer(
    event: Pick<PointerEvent, 'pointerId' | 'pointerType'>,
  ): boolean {
    return !!this._affordancePointer &&
      pointerKey(this._affordancePointer) === pointerKey(event)
  }

  private _finishAffordanceGesture(
    hoveredActionIndex: number,
    position?: Offset,
  ): void {
    this._pointerIntent = 'none'
    this._affordancePointer = undefined
    this._activeActionIndex = -1
    this._pressedActionIndex = -1
    this._pressedClearButton = false
    this._dragging = false
    this._dragStartPosition = undefined
    this._lastDragPosition = undefined
    if (position) this._updateActionHover(hoveredActionIndex, position)
    else this._clearActionInteraction()
    this.markNeedsPaint()
  }

  private _resetPendingGesture(): void {
    this._pendingGesture.resetPending()
    this._dragStartPosition = undefined
    this._lastDragPosition = undefined
  }

  private _resetPointerInteraction(): void {
    this._dragging = false
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => {
        this._pointerIntent = 'none'
        this._affordancePointer = undefined
        this._activeActionIndex = -1
        this._pressedActionIndex = -1
        this._pressedClearButton = false
        this._dragStartPosition = undefined
        this._lastDragPosition = undefined
      },
    )
  }

  private _updateActionHover(index: number, position: Offset): void {
    if (index === this._hoveredActionIndex) return
    const previous = this._actionAt(this._hoveredActionIndex)
    if (previous?.tooltip) TooltipService.currentOrNull?.hide()
    this._hoveredActionIndex = index
    const next = this._actionAt(index)
    if (next?.tooltip) TooltipService.currentOrNull?.show(next.tooltip, position)
  }

  private _clearActionInteraction(): void {
    this._hoveredClearButton = false
    const hovered = this._actionAt(this._hoveredActionIndex)
    if (hovered?.tooltip) TooltipService.currentOrNull?.hide()
    this._hoveredActionIndex = -1
    this._pressedActionIndex = -1
    this._activeActionIndex = -1
    this._pressedClearButton = false
    this._affordancePointer = undefined
    if (this._pointerIntent === 'action' || this._pointerIntent === 'clear') {
      this._pointerIntent = 'none'
    }
  }

  reset(newValue = ''): void {
    this._clearEditHistory()
    this._value = normalizeTextLength(newValue, this.maxLength)
    this._textInput.setScrollX(0)
    this._textInput.setSelection(this.value.length, this.value.length, {
      cursorPos: this.value.length,
      syncComposer: false,
    })
    if (this._focused) {
      this._textInput.setComposerValue(this.value)
      this._textInput.clearComposition()
    }
    this._refreshTextGeometry()
  }

  private _clearValue(): void {
    if (!this._showClearButton()) return
    this._hoveredClearButton = false
    FocusManager.instance.setFocus(this)
    const applied = this._applyEditorValue('', 0, 0, 'keyboard')
    this._textInput.setScrollX(0)
    this._publishUserValueChange(applied, 'clear')
    this._editSession.refresh({ resetBlink: true, syncSelectionFromComposer: false })
    this.markNeedsPaint()
  }

  dispose(): void {
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => this._clearActionInteraction(),
      () => this._blur(),
      () => this._textInput.dispose(),
      () => this._clearEditHistory(),
      () => this._valueEditorEvents.dispose(),
      () => this._focusRegistration.release(),
      () => super.dispose(),
    )
  }

  private _publishUserValueChange(
    applied: AppliedTextBoxEdit,
    reason: TextBoxValueChangeReason,
  ): void {
    if (!applied.changed) return
    runCleanupSteps([
      () => this.onChange?.(applied.value),
      () => this._valueEditorEvents.emitValueChange({
        value: applied.value,
        previousValue: applied.previousValue,
        reason,
      }),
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

function clampTextIndex(value: number, length: number): number {
  if (!Number.isFinite(value)) return length
  return Math.max(0, Math.min(length, Math.floor(value)))
}
