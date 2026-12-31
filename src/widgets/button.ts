import type { MouseCursor } from '../core/mouse_cursor'
import { createInteractionTransition } from '../animation/interaction_transition'
import { paintIconGlyph, type IconName } from './icon'
import type { RenderBoxOptions } from '../layout/render_box'
// Button: ImGui 风格按钮，支持 hover/active 状态动画

import { DrawList } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import { AnimationController } from '../animation/animation_controller'
import { Curves } from '../animation/curves'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { constrainSize, RenderObject } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import { DisposableBag, type DisposeFn } from '../core/disposable'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { ButtonPointerInteraction } from './button_pointer_interaction'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import {
  deriveButtonStyle,
  type ButtonVariant,
  resolveTextColor,
} from '../theme/component_styles'
import { DefaultThemeMotion, resolveThemeMotion } from '../theme/theme'
import { TooltipService } from './tooltip'
import { FocusableControl, paintFocusRing, type ControlInteractionSnapshot } from './focusable_control'
import { paintControlSurface, surfacePaintBounds } from './surface_appearance'

export class RenderButton extends FocusableControl implements InteractiveRenderObject, GestureArenaMember {
  static override debugTypeName = 'RenderButton'
  override get paintBounds() {
    return surfacePaintBounds(super.paintBounds)
  }

  readonly icon?: IconName

  protected setLeadingIcon(icon: IconName | undefined): void {
    if (this.icon === icon) return
    const sizeChanged = !!this.icon !== !!icon
    // Keep the public readonly field compatible with subclasses declaring icon.
    Object.assign(this, { icon })
    if (sizeChanged) this.markNeedsLayout()
    this.markNeedsPaint()
  }

  private _label: string
  onClick?: () => void
  private _loading: boolean
  tooltip: string

  private _variant: ButtonVariant
  private _disabled: boolean
  private _hoverAnim: AnimationController
  private _pressAnim: AnimationController
  private _spinAngle = 0
  private _spinDisposer?: DisposeFn
  private _disposables = new DisposableBag()
  private readonly _pointer: ButtonPointerInteraction
  private readonly _pendingGesture = new PendingPointerGesture()

  constructor(opts: RenderBoxOptions & {
    cursor?: MouseCursor
    label: string
    icon?: IconName
    onClick?: () => void
    disabled?: boolean
    loading?: boolean
    variant?: ButtonVariant
    tooltip?: string
  }) {
    super({ ...opts, disabled: (opts.disabled ?? false) || (opts.loading ?? false) })
    this._label = opts.label
    this.icon = opts.icon
    this.onClick = opts.onClick
    this._variant = opts.variant ?? 'default'
    if (opts.cursor !== undefined) this.cursor = opts.cursor
    this._disabled = opts.disabled ?? false
    this._loading = opts.loading ?? false
    this.tooltip = opts.tooltip ?? ''

    this._hoverAnim = createInteractionTransition(() => ({ theme: this.currentTheme, animationClock: this.owner?.animationClock }), 'fastDuration', { duration: DefaultThemeMotion.fastDuration, curve: Curves.easeOut })
    this._pressAnim = createInteractionTransition(() => ({ theme: this.currentTheme, animationClock: this.owner?.animationClock }), 'fastDuration', { duration: DefaultThemeMotion.fastDuration, curve: Curves.easeOut })

    this._pointer = new ButtonPointerInteraction(this, this._interaction, this._pendingGesture, this._hoverAnim, this._pressAnim)
    this._hoverAnim.addListener(() => this.markNeedsPaint())
    this._pressAnim.addListener(() => this.markNeedsPaint())
    this._disposables.addDisposable(this._hoverAnim)
    this._disposables.addDisposable(this._pressAnim)

    if (this.loading) this._startSpin()
  }

  get label(): string { return this._label }

  set label(value: string) {
    if (this._label === value) return
    this._label = value
    this.markNeedsLayout()
  }

  private _startSpin(): void {
    if (this._spinDisposer) return
    this._spinAngle = 0
    this._spinDisposer = this.registerAnimation(elapsed => {
      this._spinAngle = (elapsed * 0.15 / 16) % (Math.PI * 2)
      this.markNeedsPaint()
    })
  }

  private _stopSpin(): void {
    if (this._spinDisposer) {
      this._spinDisposer()
      this._spinDisposer = undefined
    }
  }

  protected resetPointerInteraction(): void {
    if (this._disposables.disposed) return
    this._pointer.reset()
  }

  protected override onVisibilityChanged(visible: boolean): void {
    if (!visible) this.resetPointerInteraction()
    super.onVisibilityChanged(visible)
  }

  protected get keepFocusDuringLoading(): boolean { return false }

  protected override onFocusChanged(focused: boolean): void {
    if (!focused && this.loading && this.keepFocusDuringLoading) this.setDisabledState(true)
  }

  private _applyInteractivityDisabled(disabled: boolean): boolean {
    if (this.loading && this.keepFocusDuringLoading && this.isFocused) {
      this.resetPointerInteraction()
      return false
    }
    return this.setDisabledState(disabled)
  }

  get disabled(): boolean {
    return this._disabled
  }

  set disabled(v: boolean) {
    if (this._disabled === v) return
    this._disabled = v
    if (!this._applyInteractivityDisabled(this.disabled || this.loading)) {
      this.markNeedsPaint()
    }
  }

  setDisabled(v: boolean): void {
    this.disabled = v
  }

  get variant(): ButtonVariant {
    return this._variant
  }

  set variant(value: ButtonVariant) {
    if (this._variant === value) return
    this._variant = value
    this.markNeedsPaint()
  }

  /** Update both command flags before reevaluating focus eligibility. */
  protected setButtonState(disabled: boolean, loading: boolean): void {
    if (loading === this.loading) {
      this.setDisabled(disabled)
      return
    }
    this._disabled = disabled
    this.setLoading(loading)
  }

  setLoading(v: boolean): void {
    if (this.loading === v) return
    this._loading = v
    if (v) {
      this._startSpin()
    } else {
      this._stopSpin()
    }
    this.markNeedsLayout()
    if (!this._applyInteractivityDisabled(this.disabled || this.loading)) {
      this.markNeedsPaint()
    }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  get loading(): boolean { return this._loading }
  set loading(value: boolean) { this.setLoading(value) }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const s = deriveButtonStyle(context.theme, this._variant)
    const textW = TextMeasurer.measureWidth(this.label, s.fontSize, s.fontFamily, s.fontWeight)
    const contentW = this.loading
      ? this._loadingContentWidth(s, textW)
      : textW + this._iconSpace(s.fontSize, textW)
    this.size = constrainSize(constraints, {
      width: contentW + s.paddingH * 2,
      height: s.fontSize + s.paddingV * 2,
    })
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const motion = resolveThemeMotion(context.theme)
    this._hoverAnim.duration = motion.fastDuration
    this._pressAnim.duration = motion.fastDuration
    const s = deriveButtonStyle(context.theme, this._variant)
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w, height: h } = this.size

    const disabled = this.isDisabled || this.loading
    const { bg, pressProgress, hoverProgress, controlSurface } = this._pointer.resolveSurface(context.theme, s, disabled)

    const isBorderlessVariant = this._variant === 'text' || this._variant === 'link'
    // Text actions have no surface at rest. Keep focus, text and hover transitions below.
    if (!isBorderlessVariant || bg.a > 0 || (s.borderWidth > 0 && s.borderColor.a > 0)) paintControlSurface(
      dl,
      { x, y, width: w, height: h },
      {
        background: bg,
        border: s.borderColor,
        borderWidth: s.borderWidth,
        borderRadius: s.borderRadius,
      },
      {
        theme: context.theme,
        hoverProgress,
        interactive: !isBorderlessVariant,
        role: this._variant === 'success' || this._variant === 'warning' ? 'semantic'
          : this._variant === 'primary' || this._variant === 'danger' ? this._variant : 'secondary',
        pressed: this._interaction.isPressed,
        pressProgress,
        disabled,
        ...controlSurface,
      },
    )
    if (this.isFocused && !this.isDisabled) {
      paintFocusRing(dl, s.focusedBorder, x, y, w, h, s.borderRadius, bg)
    }

    const textColor = resolveTextColor(s, disabled ? 'disabled' : 'normal')

    if (this.loading) {
      const spinnerSize = this._spinnerSize(s)
      const spinnerGap = this._spinnerGap(s)
      const textW = TextMeasurer.measureWidth(this.label, s.fontSize, s.fontFamily, s.fontWeight)
      const contentW = this._loadingContentWidth(s, textW)
      const availableContentW = Math.max(0, w - s.paddingH * 2)
      const contentX = x + s.paddingH + Math.max(0, (availableContentW - contentW) / 2)
      const cy = y + h / 2
      const cx = contentX + spinnerSize / 2
      const r = spinnerSize / 2
      const ctx2d = (dl as any).ctx as CanvasRenderingContext2D
      ctx2d.save()
      ctx2d.strokeStyle = `rgba(${s.focusedBorder.r},${s.focusedBorder.g},${s.focusedBorder.b},0.8)`
      ctx2d.lineWidth = 2
      ctx2d.lineCap = 'round'
      ctx2d.beginPath()
      ctx2d.arc(cx, cy, r, this._spinAngle, this._spinAngle + Math.PI * 1.2)
      ctx2d.stroke()
      ctx2d.restore()

      if (this.label) {
        paintSingleLineText(dl, {
          text: this.label,
          x: contentX + spinnerSize + spinnerGap,
          y: cy,
          maxWidth: Math.max(0, x + w - s.paddingH - (contentX + spinnerSize + spinnerGap)),
          color: textColor,
          fontSize: s.fontSize,
          fontFamily: s.fontFamily,
          fontWeight: s.fontWeight,
        })
      }
    } else {
      // 文字居中
      const room = Math.max(0, w - s.paddingH * 2)
      const textWidth = this.icon ? TextMeasurer.measureWidth(this.label, s.fontSize, s.fontFamily, s.fontWeight) : 0
      const leading = this._iconSpace(s.fontSize, textWidth, room)
      const textX = x + (w + leading) / 2
      const textY = y + h / 2
      if (leading && this.icon) {
        const labelW = Math.min(room - leading, textWidth)
        paintIconGlyph(context, { name: this.icon, color: textColor, size: s.fontSize,
          x: x + (w - labelW - leading) / 2, y: textY - s.fontSize / 2 })
      }
      const paintedText = paintSingleLineText(dl, {
        text: this.label,
        x: textX,
        y: textY,
        maxWidth: room - leading,
        color: textColor,
        fontSize: s.fontSize,
        fontFamily: s.fontFamily,
        fontWeight: s.fontWeight,
        align: 'center',
      })
      if (this._variant === 'link' && this.label) {
        const underlineY = Math.min(y + h - 3, textY + s.fontSize / 2 + 1)
        dl.line(textX - paintedText.width / 2, underlineY, textX + paintedText.width / 2, underlineY, textColor, 1)
      }
    }
  }

  private _iconSpace(size: number, textWidth: number, room = Infinity): number {
    if (!this.icon) return 0
    const leading = size + (textWidth > 0 ? 7 : 0)
    return room + 1e-6 >= leading + Math.min(textWidth, size) ? leading : 0
  }

  private _spinnerSize(style: ReturnType<typeof deriveButtonStyle>): number {
    return style.fontSize * 0.8
  }

  private _spinnerGap(style: ReturnType<typeof deriveButtonStyle>): number {
    return this.icon ? style.fontSize + 7 - this._spinnerSize(style) : Math.max(6, style.paddingH * 0.75)
  }

  private _loadingContentWidth(style: ReturnType<typeof deriveButtonStyle>, textW: number): number {
    const spinnerSize = this._spinnerSize(style)
    if (!this.label) return spinnerSize
    return spinnerSize + this._spinnerGap(style) + textW
  }

  // ---- 交互 ----

  onPointerDown(e: PointerEvent): void {
    if (!this.loading) this._pointer.onPointerDown(e)
  }

  onPointerUp(e: PointerEvent): void {
    this._pointer.onPointerUp(e)
  }

  onPointerMove(e: PointerEvent): void {
    if (!this.loading) this._pointer.onPointerMove(e)
  }

  onPointerCancel(e: PointerEvent): void {
    if (this._disposables.disposed) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    this.resetPointerInteraction()
  }

  onPointerLeave(_e: PointerEvent): void {
    if (this._disposables.disposed) return
    this._pointer.onPointerLeave(_e)
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled || this.loading) return false
    if (event.key !== 'Enter' && event.key !== ' ') return false
    event.preventDefault()
    this.onClick?.()
    return true
  }

  acceptGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._pointer.acceptGesture(pointerId, pointerType)
  }

  rejectGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._pointer.rejectGesture(pointerId, pointerType)
  }

  protected override onDisabledStateChanged(disabled: boolean, previous: ControlInteractionSnapshot): void {
    if (!disabled) return
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => { if (previous.pressed) this._pressAnim.reverse() },
      () => { if (previous.hovered) this._hoverAnim.reverse() },
      () => {
        if (previous.hovered && this.tooltip) TooltipService.currentOrNull?.hide()
      },
    )
  }

  dispose(): void {
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => {
        if (this._interaction.isHovered && this.tooltip) TooltipService.currentOrNull?.hide()
      },
      () => this._stopSpin(),
      () => this._disposables.dispose(),
      () => super.dispose(),
      () => { this.onClick = undefined },
    )
  }
}
