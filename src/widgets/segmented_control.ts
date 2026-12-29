import { deriveComponentPolicy } from '../theme/component_policy'
import { createInteractionTransition } from '../animation/interaction_transition'
import { surfaceFinish } from '../rendering/surface_material'
import { DrawList } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import { AnimationController } from '../animation/animation_controller'
import { Curves } from '../animation/curves'
import { DefaultThemeMotion, resolveThemeMotion, rgba } from '../theme/theme'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset, Rect } from '../core/render_object'
import { RenderObject } from '../core/render_object'
import { runCleanupSteps, type DisposeFn } from '../core/disposable'
import { TextMeasurer } from '../core/text_measurer'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import {
  deriveSegmentedControlStyle,
  resolveBgColor,
  resolveTextColor,
  type SegmentedControlStyleTokens,
} from '../theme/component_styles'
import { FocusableControl, paintFocusRing } from './focusable_control'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorValueChangeListener,
} from './value_editor'

export interface SegmentedControlOption {
  value: string
  label: string
  /** Optional authored alternative, used only when the full label would be clipped. */
  compactLabel?: string
  disabled?: boolean
}

interface SegmentLayout {
  option: SegmentedControlOption
  label: string
  rect: Rect
}

export type SegmentedControlValueChangeReason = 'selection' | 'options-reconcile'

export class RenderSegmentedControl extends FocusableControl implements
  InteractiveRenderObject,
  ValueEditor<string, SegmentedControlValueChangeReason, undefined> {
  static override debugTypeName = 'RenderSegmentedControl'
  options: SegmentedControlOption[]
  onChange?: (value: string) => void

  private _value: string
  private _disabled: boolean
  private _hoveredValue = ''
  private _pressedValue = ''
  private _focusedValue = ''
  private _segments: SegmentLayout[] = []
  private _thumbFrom: { x: number; width: number } | null = null
  private readonly _thumbAnim: AnimationController
  private readonly _valueEditorEvents = new ValueEditorEventEmitter<
    string,
    SegmentedControlValueChangeReason,
    undefined
  >()

  constructor(options: {
    options: SegmentedControlOption[]
    value?: string
    disabled?: boolean
    onChange?: (value: string) => void
  }) {
    super({ disabled: options.disabled ?? false })
    this.options = options.options
    this._value = options.value ?? options.options.find(option => !option.disabled)?.value ?? ''
    this._disabled = options.disabled ?? false
    this._focusedValue = this._value || this._firstEnabledValue()
    this.onChange = options.onChange
    this._thumbAnim = createInteractionTransition(() => ({ theme: this.currentTheme, animationClock: this.owner?.animationClock }), 'fastDuration', {
      initialValue: 1,
      duration: DefaultThemeMotion.fastDuration,
      curve: Curves.easeOut,
    })
    this._thumbAnim.addListener(() => this.markNeedsPaint())
  }

  get value(): string {
    return this._value
  }

  set value(value: string) {
    if (this._value === value) return
    this._value = value
    this._focusedValue = value || this._focusedValue
    this._finishThumbAnimation()
    this.markNeedsPaint()
  }

  get disabled(): boolean {
    return this._disabled
  }

  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    this.setDisabledState(value)
  }

  getValue(): string {
    return this.value
  }

  setValue(value: string): void {
    this.value = value
  }

  subscribeValueChange(
    listener: ValueEditorValueChangeListener<string, SegmentedControlValueChangeReason, undefined>,
  ): DisposeFn {
    return this._valueEditorEvents.subscribeValueChange(listener)
  }

  subscribeBlur(listener: () => void): DisposeFn {
    return this._valueEditorEvents.subscribeBlur(listener)
  }

  setOptions(options: SegmentedControlOption[], value = this._value): void {
    const previousValue = this._value
    this.options = options
    this._value = options.some(option => option.value === value) ? value : this._firstEnabledValue()
    this._focusedValue = this._value || this._firstEnabledValue()
    this._finishThumbAnimation()
    this.markNeedsLayout()
    if (this._value !== previousValue) {
      this._valueEditorEvents.emitValueChange({
        value: this._value,
        previousValue,
        reason: 'options-reconcile',
        userInitiated: false,
      })
    }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = deriveSegmentedControlStyle(context.theme)
    const measured = this._measureSegments(style)
    const naturalWidth = measured.reduce((sum, segment) => sum + segment.rect.width, 0)
    const width = Math.max(constraints.minWidth, Math.min(constraints.maxWidth, naturalWidth))
    const nextHeight = Math.max(constraints.minHeight, Math.min(constraints.maxHeight, style.height))
    const prevWidth = this.size.width
    const prevHeight = this.size.height
    this.size = {
      width,
      height: nextHeight,
    }
    const nextSegments = this._layoutSegments(measured, naturalWidth, style, width, nextHeight, deriveComponentPolicy(context.theme).control === 'satin')
    const geometryChanged =
      prevWidth !== width ||
      prevHeight !== nextHeight ||
      nextSegments.length !== this._segments.length ||
      nextSegments.some((seg, i) => {
        const prev = this._segments[i]
        return !prev || prev.rect.x !== seg.rect.x || prev.rect.width !== seg.rect.width
      })
    this._segments = nextSegments
    if (geometryChanged || (context.theme.contrastMode === 'high' && (this._thumbAnim.isAnimating || this._thumbFrom !== null))) {
      this._finishThumbAnimation()
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const motion = resolveThemeMotion(context.theme)
    this._thumbAnim.duration = motion.fastDuration
    if (context.theme.contrastMode === 'high' && (this._thumbFrom !== null || this._thumbAnim.isAnimating)) {
      this._thumbFrom = null
      this._thumbAnim.stop()
    }
    const style = deriveSegmentedControlStyle(context.theme)
    const dl = new DrawList(context)
    const radius = Math.min(style.borderRadius, this.size.height / 2)
    dl.fillAndStrokeRect(
      offset.x,
      offset.y,
      this.size.width,
      this.size.height,
      style.containerBg,
      style.borderWidth > 0 ? style.containerBorder : undefined,
      style.borderWidth,
      radius,
      surfaceFinish(context.theme, 'inset', this.isDisabled),
    )

    // Paint sliding/floating selected pill thumb first so hover/text/focus layer cleanly over it.
    const selectedSegment = this._segments.find(segment => segment.option.value === this._value)
    if (selectedSegment) {
      const isSelectedDisabled = this.isDisabled || !!selectedSegment.option.disabled
      const selectedState = {
        disabled: isSelectedDisabled,
        selected: true,
        pressed: selectedSegment.option.value === this._pressedValue,
        hovered: selectedSegment.option.value === this._hoveredValue,
        focused: this.isFocusVisible && selectedSegment.option.value === this._focusValue(),
      }
      const pillBg = resolveBgColor(style.segmentBg, selectedState)
      const inset = 2
      const currentPill = this._currentPillRect() ?? { x: selectedSegment.rect.x, width: selectedSegment.rect.width }
      const clampedLeft = Math.max(0, Math.min(this.size.width, currentPill.x))
      const clampedRight = Math.max(clampedLeft, Math.min(this.size.width, currentPill.x + currentPill.width))
      const pillX = offset.x + clampedLeft + inset
      const pillY = offset.y + selectedSegment.rect.y + inset
      const pillW = Math.max(0, clampedRight - clampedLeft - inset * 2)
      const pillH = Math.max(0, selectedSegment.rect.height - inset * 2)
      const pillRadius = Math.max(0, radius - 1.5)
      if (pillBg.a > 0 && pillW > 0 && pillH > 0) {
        dl.pushRoundedClip(offset.x, offset.y, this.size.width, this.size.height, radius)
        if (!isSelectedDisabled) {
          if (context.theme.contrastMode !== 'high') dl.outerShadow(pillX, pillY, pillW, pillH, 3, rgba(0, 0, 0, 0.12), pillRadius, 0, 1)
          dl.fillAndStrokeRect(pillX, pillY, pillW, pillH, pillBg, style.selectedBorder, 1, pillRadius,
            surfaceFinish(context.theme, selectedState.pressed ? 'inset' : 'satin'))
        } else {
          dl.fillRect(pillX, pillY, pillW, pillH, pillBg, pillRadius)
        }
        dl.popClip()
      }
    }

    for (let index = 0; index < this._segments.length; index += 1) {
      const segment = this._segments[index]!
      const rect = segment.rect
      const x = offset.x + rect.x
      const y = offset.y + rect.y
      const isDisabled = this.isDisabled || !!segment.option.disabled
      const isSelected = segment.option.value === this._value
      const isHovered = segment.option.value === this._hoveredValue
      const isPressed = segment.option.value === this._pressedValue
      const state = {
        disabled: isDisabled,
        selected: isSelected,
        pressed: isPressed,
        hovered: isHovered,
        focused: this.isFocusVisible && segment.option.value === this._focusValue(),
      }
      if (!isSelected) {
        const bg = resolveBgColor(style.segmentBg, state)
        const inset = 1
        const segW = Math.max(0, rect.width - inset * 2)
        const segH = Math.max(0, rect.height - inset * 2)
        const segRadius = Math.max(0, radius - 0.5)
        if (bg.a > 0 && segW > 0 && segH > 0) {
          dl.fillRect(x + inset, y + inset, segW, segH, bg, segRadius)
        }
      }
      if (index > 0 && !isSelected && this._segments[index - 1]?.option.value !== this._value) {
        dl.line(x, y + 6, x, y + rect.height - 6, style.separator, 1)
      }
      if (this.isFocused && segment.option.value === this._focusValue() && !isDisabled) {
        paintFocusRing(dl, style.focusedBorder, x + 1, y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2), this._segmentRadius(index, radius), resolveBgColor(style.segmentBg, state))
      }
      const textPadX = Math.min(4, Math.floor(rect.width / 6))
      const maxTextW = Math.max(0, rect.width - textPadX * 2)
      if (maxTextW > 0) {
        dl.pushClip(x + textPadX, y, maxTextW, rect.height)
        paintSingleLineText(dl, {
          text: segment.label,
          x: x + rect.width / 2,
          y: y + rect.height / 2,
          maxWidth: maxTextW,
          color: resolveTextColor(style.segmentText, state),
          fontSize: style.fontSize,
          fontFamily: style.fontFamily,
          align: 'center',
          baseline: 'middle',
          fontWeight: isSelected ? style.selectedFontWeight : style.fontWeight,
        })
        dl.popClip()
      }
    }
  }

  onPointerDown(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this.isDisabled || !this.hitTest(event.position)) return
    this.requestFocus()
    const option = this._optionAt(event.position)
    if (!option || option.disabled) return
    this._pressedValue = option.value
    this._focusedValue = option.value
    this.markNeedsPaint()
  }

  onPointerMove(event: PointerEvent): void {
    if (this.isDisabled) return
    const option = this._optionAt(event.position)
    const next = option && !option.disabled ? option.value : ''
    if (next === this._hoveredValue) return
    this._hoveredValue = next
    this.markNeedsPaint()
  }

  onPointerUp(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this.isDisabled) return
    const pressed = this._pressedValue
    this._pressedValue = ''
    const option = this._optionAt(event.position)
    if (option && !option.disabled && option.value === pressed) {
      this._select(option.value)
      return
    }
    if (pressed) this.markNeedsPaint()
  }

  onPointerCancel(_event: PointerEvent): void {
    if (!this._pressedValue && !this._hoveredValue) return
    this._pressedValue = ''
    this._hoveredValue = ''
    this.markNeedsPaint()
  }

  onPointerLeave(_event: PointerEvent): void {
    if (!this._hoveredValue) return
    this._hoveredValue = ''
    this.markNeedsPaint()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled) return false
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault()
        this._moveSelection(-1)
        return true
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault()
        this._moveSelection(1)
        return true
      case 'Home':
        event.preventDefault()
        this._select(this._firstEnabledValue())
        return true
      case 'End':
        event.preventDefault()
        this._select(this._lastEnabledValue())
        return true
      case 'Enter':
      case ' ':
        event.preventDefault()
        this._select(this._focusValue())
        return true
      default:
        return false
    }
  }

  protected override onFocusChanged(focused: boolean): void {
    if (focused && !this._focusedValue) {
      this._focusedValue = this._value || this._firstEnabledValue()
    }
    if (!focused) this._valueEditorEvents.emitBlur()
  }

  protected override onDisabledStateChanged(disabled: boolean): void {
    if (!disabled) return
    this._hoveredValue = ''
    this._pressedValue = ''
    this._finishThumbAnimation()
  }

  protected override onVisibilityChanged(visible: boolean): void {
    super.onVisibilityChanged(visible)
    if (!visible) this._finishThumbAnimation()
  }

  debugState(): {
    value: string
    hoveredValue: string
    pressedValue: string
    segmentRects: Rect[]
  } {
    return {
      value: this._value,
      hoveredValue: this._hoveredValue,
      pressedValue: this._pressedValue,
      segmentRects: this._segments.map(segment => ({ ...segment.rect })),
    }
  }

  private _measureSegments(style: SegmentedControlStyleTokens): SegmentLayout[] {
    return this.options.map(option => {
      const labelWidth = TextMeasurer.measureWidth(option.label, style.fontSize, style.fontFamily, style.selectedFontWeight)
      return {
        option,
        label: option.label,
        rect: {
          x: 0,
          y: 0,
          width: Math.ceil(labelWidth + style.paddingX * 2),
          height: style.height,
        },
      }
    })
  }

  private _layoutSegments(measured: SegmentLayout[], naturalWidth: number, style: SegmentedControlStyleTokens, width: number, height: number, refined: boolean): SegmentLayout[] {
    if (measured.length === 0) return []
    // Spend padding before shortening words. Preserve one geometry for paint and hit testing.
    const spare = width - (naturalWidth - measured.length * 2 * style.paddingX)
    const trimPadding = refined && width < naturalWidth && spare >= measured.length * 8
    const scale = naturalWidth > width && naturalWidth > 0 ? width / naturalWidth : 1
    const extraPerSegment = scale < 1 ? 0 : Math.max(0, (width - naturalWidth) / measured.length)
    let x = 0
    return measured.map((segment, index) => {
      const isLast = index === measured.length - 1
      const segmentWidth = isLast
        ? Math.max(0, width - x)
        : trimPadding ? segment.rect.width - style.paddingX * 2 + spare / measured.length
        : Math.max(0, segment.rect.width * scale + extraPerSegment)
      const rect = { x, y: 0, width: segmentWidth, height }
      x += segmentWidth
      const label = segment.option.compactLabel && segment.rect.width - style.paddingX * 2 > segmentWidth - 8
        ? segment.option.compactLabel : segment.option.label
      return { option: segment.option, label, rect }
    })
  }

  private _segmentRadius(index: number, radius: number): number {
    return index === 0 || index === this._segments.length - 1 ? radius : 0
  }

  private _optionAt(position: Offset): SegmentedControlOption | null {
    const g = this.globalOffset
    for (const segment of this._segments) {
      const rect = segment.rect
      if (
        position.x >= g.x + rect.x &&
        position.x <= g.x + rect.x + rect.width &&
        position.y >= g.y + rect.y &&
        position.y <= g.y + rect.y + rect.height
      ) {
        return segment.option
      }
    }
    return null
  }

  private _select(value: string): void {
    if (!value || this._isDisabledValue(value)) return
    this._focusedValue = value
    if (this._value === value) {
      this.markNeedsPaint()
      return
    }
    const previousValue = this._value
    const startRect = this._currentPillRect() ?? this._segments.find(segment => segment.option.value === previousValue)?.rect ?? null
    this._value = value
    if (
      startRect &&
      this._segments.some(segment => segment.option.value === value) &&
      this.currentTheme.contrastMode !== 'high'
    ) {
      this._thumbFrom = { x: startRect.x, width: startRect.width }
      this._thumbAnim.resetValue(0)
      this._thumbAnim.forward()
    } else {
      this._finishThumbAnimation()
    }
    runCleanupSteps([
      () => this.onChange?.(value),
      () => this._valueEditorEvents.emitValueChange({
        value,
        previousValue,
        reason: 'selection',
      }),
    ])
    this.markNeedsPaint()
  }

  private _moveSelection(delta: 1 | -1): void {
    const enabled = this.options.filter(option => !option.disabled)
    if (enabled.length === 0) return
    const current = this._focusValue()
    const currentIndex = enabled.findIndex(option => option.value === current)
    const nextIndex = currentIndex >= 0
      ? (currentIndex + delta + enabled.length) % enabled.length
      : 0
    this._select(enabled[nextIndex]!.value)
  }

  private _focusValue(): string {
    return this._focusedValue || this._value || this._firstEnabledValue()
  }

  private _firstEnabledValue(): string {
    return this.options.find(option => !option.disabled)?.value ?? ''
  }

  private _lastEnabledValue(): string {
    return [...this.options].reverse().find(option => !option.disabled)?.value ?? ''
  }

  private _currentPillRect(): { x: number; width: number } | null {
    const selected = this._segments.find(segment => segment.option.value === this._value)
    if (!selected) return null
    const t = this._thumbAnim.value
    if (this._thumbFrom && t < 1) {
      return {
        x: this._thumbFrom.x + (selected.rect.x - this._thumbFrom.x) * t,
        width: this._thumbFrom.width + (selected.rect.width - this._thumbFrom.width) * t,
      }
    }
    return { x: selected.rect.x, width: selected.rect.width }
  }

  private _finishThumbAnimation(): void {
    this._thumbFrom = null
    this._thumbAnim.resetValue(1)
  }

  private _isDisabledValue(value: string): boolean {
    const option = this.options.find(option => option.value === value)
    return option ? option.disabled === true : true
  }

  dispose(): void {
    runCleanupSteps([
      () => this._thumbAnim.dispose(),
      () => this._valueEditorEvents.dispose(),
      () => super.dispose(),
      () => { this.onChange = undefined },
    ])
  }
}
