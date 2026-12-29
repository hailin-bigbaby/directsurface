import { paintMarkFocus, markFocusOutset } from '../rendering/focus_ring'
import { createInteractionTransition } from '../animation/interaction_transition'
import { deriveComponentPolicy } from '../theme/component_policy'
import { accentFinish, indicatorSurface, blendFinish, paintLensCircle, surfaceFinish } from '../rendering/surface_material'
// Switch: 开关组件
// AnimationController 驱动滑块位移和背景色过渡

import { DrawList, prepareCircleShadow } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import { AnimationController } from '../animation/animation_controller'
import { Curves } from '../animation/curves'
import { TextMeasurer } from '../core/text_measurer'
import { colorToCSS, lerpColor, resolveThemeMotion } from '../theme/theme'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { RenderObject } from '../core/render_object'
import { runCleanupSteps, type DisposeFn } from '../core/disposable'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import {
  compositeColor,
  contrastRatio,
  deriveSwitchStyle,
  interpolateBgColor,
  resolveBgColor,
  resolveContrastText,
  resolveTextColor,
} from '../theme/component_styles'
import { FocusableControl, type ControlInteractionSnapshot } from './focusable_control'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorValueChangeListener,
} from './value_editor'

export type SwitchValueChangeReason = 'toggle'

export class RenderSwitch extends FocusableControl implements
  InteractiveRenderObject,
  GestureArenaMember,
  ValueEditor<boolean, SwitchValueChangeReason, undefined> {
  static override debugTypeName = 'RenderSwitch'
  private _checked: boolean
  private _disabled: boolean
  label: string
  onChange?: (checked: boolean) => void

  private _toggleAnim: AnimationController
  private _hoverAnim: AnimationController
  private readonly _pendingGesture = new PendingPointerGesture()
  private readonly _valueEditorEvents = new ValueEditorEventEmitter<
    boolean,
    SwitchValueChangeReason,
    undefined
  >()

  private get _trackW(): number { return deriveSwitchStyle(this.currentTheme).trackWidth }
  private get _trackH(): number { return deriveSwitchStyle(this.currentTheme).trackHeight }
  private get _thumbR(): number { return deriveSwitchStyle(this.currentTheme).thumbRadius }

  constructor(opts: {
    checked?: boolean
    label?: string
    disabled?: boolean
    onChange?: (checked: boolean) => void
  }) {
    super({ disabled: opts.disabled ?? false })
    this._checked = opts.checked ?? false
    this.label = opts.label ?? ''
    this._disabled = opts.disabled ?? false
    this.onChange = opts.onChange

    this._toggleAnim = createInteractionTransition(() => ({ theme: this.currentTheme, animationClock: this.owner?.animationClock }), 'normalDuration', {
      initialValue: this.checked ? 1 : 0,
      duration: 180,
      curve: Curves.easeInOut,
    })
    this._hoverAnim = createInteractionTransition(() => ({ theme: this.currentTheme, animationClock: this.owner?.animationClock }), 'fastDuration', { duration: 120, curve: Curves.easeOut })

    this._toggleAnim.addListener(() => this.markNeedsPaint())
    this._hoverAnim.addListener(() => this.markNeedsPaint())
  }

  get disabled(): boolean { return this._disabled }
  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    this.setDisabledState(value)
  }

  getValue(): boolean {
    return this.checked
  }

  setValue(value: boolean): void {
    this.checked = value
  }

  subscribeValueChange(
    listener: ValueEditorValueChangeListener<boolean, SwitchValueChangeReason, undefined>,
  ): DisposeFn {
    return this._valueEditorEvents.subscribeValueChange(listener)
  }

  subscribeBlur(listener: () => void): DisposeFn {
    return this._valueEditorEvents.subscribeBlur(listener)
  }

  override get paintBounds() {
    const { x, y, width, height } = super.paintBounds
    const pad = markFocusOutset
    return { x: x - pad, y: y - pad, width: width + pad * 2, height: height + pad * 2 }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const s = deriveSwitchStyle(context.theme)
    const labelW = this.label
      ? TextMeasurer.measureWidth(this.label, s.fontSize, s.fontFamily) + s.itemSpacing
      : 0
    this.size = {
      width: Math.min(constraints.maxWidth, this._trackW + labelW),
      height: s.height,
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const motion = resolveThemeMotion(context.theme)
    this._toggleAnim.duration = motion.normalDuration
    this._hoverAnim.duration = motion.fastDuration
    const s = deriveSwitchStyle(context.theme)
    const dl = new DrawList(context)
    const { x, y } = offset
    const { height: h, width: w } = this.size
    const tv = this._toggleAnim.value
    const hv = this._hoverAnim.value
    const state = this._interaction.state

    const trackW = this._trackW
    const trackH = this._trackH
    const thumbR = this._thumbR
    const trackX = x
    const trackY = y + (h - trackH) / 2

    const offColor = this.isDisabled
      ? resolveBgColor(s.offTrackBg, 'disabled')
      : interpolateBgColor(s.offTrackBg, 'normal', 'hovered', hv)
    const onColor = this.isDisabled
      ? resolveBgColor(s.onTrackBg, 'disabled')
      : interpolateBgColor(s.onTrackBg, 'normal', 'hovered', hv)
    const trackColor = lerpColor(offColor, onColor, tv)

    const rawBorder = this.isDisabled
      ? resolveBgColor(s.trackBorder, 'disabled')
      : interpolateBgColor(s.trackBorder, 'normal', 'hovered', hv)
    const borderAlpha = context.theme.contrastMode === 'high'
      ? rawBorder.a
      : rawBorder.a * Math.max(0, 1 - tv)
    const trackBorderColor = borderAlpha > 0.01 ? { ...rawBorder, a: borderAlpha } : undefined
    const lens = deriveComponentPolicy(context.theme).thumb === 'lens' && !this.isDisabled
    const inset = surfaceFinish(context.theme, 'track', this.isDisabled)
    const trackFinish = inset ? blendFinish(inset, indicatorSurface(context.theme, accentFinish), tv) : undefined
    dl.fillAndStrokeRect(trackX, trackY, trackW, trackH, trackColor, trackBorderColor, 1, trackH / 2, trackFinish ?? { hairline: true })
    if (this.isFocusVisible && !this.isDisabled) {
      paintMarkFocus(dl, context.theme, trackX, trackY, trackW, trackH, trackH / 2)
    }
    const thumbInset = Math.max(2, (trackH - thumbR * 2) / 2)
    const thumbTravel = Math.max(0, trackW - thumbR * 2 - thumbInset * 2)
    const thumbX = trackX + thumbR + thumbInset + thumbTravel * tv
    const thumbY = trackY + trackH / 2

    const ctx = context.ctx
    const offThumbColor = resolveBgColor(s.thumbBg, state)
    const onThumbColor = resolveBgColor(s.onThumbBg, state)
    let thumbColor = lerpColor(offThumbColor, onThumbColor, tv)
    const effectiveTrack = compositeColor(trackColor, context.theme.surfacePanel)
    const highContrast = context.theme.contrastMode === 'high'
    const minThumbContrast = highContrast ? 3 : tv > 0.05 ? 2 : 0
    if (!lens && (!this.isDisabled || highContrast) && minThumbContrast > 0 && contrastRatio(thumbColor, effectiveTrack, context.theme.surfacePanel) < minThumbContrast) {
      thumbColor = resolveContrastText(context.theme, effectiveTrack, thumbColor, context.theme.surfacePanel)
    }
    if (lens) {
      paintLensCircle(ctx, thumbX, thumbY, thumbR, thumbColor, 'thumb', s.thumbShadowColor, 3, 1)
    } else {
      ctx.save()
      if (!this.isDisabled && !highContrast) prepareCircleShadow(ctx, thumbX, thumbY, thumbR, s.thumbShadowColor, 3, 1)
      ctx.beginPath()
      ctx.arc(thumbX, thumbY, thumbR, 0, Math.PI * 2)
      ctx.fillStyle = colorToCSS(thumbColor)
      ctx.fill()
      ctx.restore()
    }
    if (highContrast) {
      const dynamicBorder = contrastRatio(s.thumbBorder, effectiveTrack, context.theme.surfacePanel) >= 3
        ? s.thumbBorder
        : resolveContrastText(context.theme, effectiveTrack, context.theme.borderControl, context.theme.surfacePanel)
      if (dynamicBorder.a > 0) {
        dl.strokeCircle(thumbX, thumbY, Math.max(0.5, thumbR - 0.5), dynamicBorder, 1)
      }
    } else if (s.thumbBorder.a > 0) {
      dl.strokeCircle(thumbX, thumbY, Math.max(0.5, thumbR - 0.5), s.thumbBorder, 1)
    }

    if (this.label) {
      const labelX = trackX + trackW + s.itemSpacing
      paintSingleLineText(dl, {
        text: this.label,
        x: labelX,
        y: y + h / 2,
        maxWidth: Math.max(0, x + w - labelX),
        color: resolveTextColor(s.labelText, state),
        fontSize: s.fontSize,
        fontFamily: s.fontFamily,
      })
    }
  }

  private _toggle(): void {
    if (this.isDisabled) return
    const previousValue = this.checked
    this.checked = !this.checked
    runCleanupSteps([
      () => this.onChange?.(this.checked),
      () => this._valueEditorEvents.emitValueChange({
        value: this.checked,
        previousValue,
        reason: 'toggle',
      }),
    ])
  }

  onPointerDown(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (this.isDisabled || !this.hitTest(e.position)) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    this._resetPendingGesture()
    this.requestFocus()
    if (!this._interaction.press()) return
    this._pendingGesture.begin(e, this, { captureOnAccept: false })
    this.markNeedsPaint()
  }

  get checked(): boolean { return this._checked }
  set checked(value: boolean) {
    if (this._checked === value) return
    this._checked = value
    if (this._checked) this._toggleAnim.forward()
    else this._toggleAnim.reverse()
    this.markNeedsPaint()
  }

  onPointerUp(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (this.isDisabled) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    const shouldToggle = this._interaction.isPressed && this.hitTest(e.position)
    const released = this._interaction.release()
    this._pendingGesture.resolveTerminal(
      shouldToggle ? 'accepted' : 'rejected',
      () => { if (released) this.markNeedsPaint() },
      () => { if (shouldToggle) this._toggle() },
    )
  }

  onPointerMove(e: PointerEvent): void {
    if (this.isDisabled) return
    const isHovered = this.hitTest(e.position)
    const hoverChanged = isHovered
      ? this._interaction.enterHover()
      : this._interaction.leaveHover()
    if (hoverChanged) {
      if (isHovered) this._hoverAnim.forward()
      else this._hoverAnim.reverse()
      this.markNeedsPaint()
    }
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled) return false
    if (event.key !== 'Enter' && event.key !== ' ') return false
    event.preventDefault()
    this._toggle()
    return true
  }

  onPointerCancel(e: PointerEvent): void {
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(e)) return
    this._interaction.release()
    this._interaction.leaveHover()
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => this._hoverAnim.reverse(),
      () => this.markNeedsPaint(),
    )
  }

  onPointerLeave(_e: PointerEvent): void {
    if (!this._interaction.leaveHover()) return
    this._hoverAnim.reverse()
    this.markNeedsPaint()
  }

  protected override onDisabledStateChanged(disabled: boolean, previous: ControlInteractionSnapshot): void {
    if (!disabled) return
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => { if (previous.hovered) this._hoverAnim.reverse() },
    )
  }

  protected override onFocusChanged(focused: boolean): void {
    if (!focused) this._valueEditorEvents.emitBlur()
  }

  acceptGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._pendingGesture.accept(pointerId, pointerType)
  }

  rejectGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    if (!this._pendingGesture.reject(pointerId, pointerType)) return
    this._interaction.release()
    this.markNeedsPaint()
  }

  private _resetPendingGesture(): void {
    this._pendingGesture.resetPending()
  }

  dispose(): void {
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => this._valueEditorEvents.dispose(),
      () => this._toggleAnim.dispose(),
      () => this._hoverAnim.dispose(),
      () => super.dispose(),
      () => { this.onChange = undefined },
    )
  }
}
