import { deriveComponentPolicy } from '../theme/component_policy'
import { lerpColor, type ResolvedTheme } from '../theme/theme'
import { interpolateBgColor, resolveBgColor, type ButtonStyleTokens } from '../theme/component_styles'
import type { AnimationController } from '../animation/animation_controller'
import type { InteractiveStateController } from '../core/interactive_state_controller'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { isPrimaryPointerButton, type PointerEvent } from '../gestures/hit_test'
import type { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import type { FocusableControl } from './focusable_control'
import { TooltipService } from './tooltip'

type ButtonHost = FocusableControl & GestureArenaMember & { tooltip: string; onClick?: () => void }

export class ButtonPointerInteraction {
  constructor(
    private readonly host: ButtonHost,
    private readonly _interaction: InteractiveStateController,
    private readonly _pendingGesture: PendingPointerGesture,
    private readonly _hoverAnim: AnimationController,
    private readonly _pressAnim: AnimationController,
  ) {}

  resolveSurface(theme: ResolvedTheme, style: ButtonStyleTokens, disabled = this._interaction.isDisabled) {
    const policy = deriveComponentPolicy(theme)
    const animated = policy.buttonTransition === 'animated' && style.animateBackground !== false && !disabled && policy.transitionMs > 0
    const hover = animated ? this._hoverAnim.value : this._interaction.isHovered ? 1 : 0
    const pressProgress = animated ? this._pressAnim.value : this._interaction.isPressed ? 1 : 0
    const base = hover <= 0 ? resolveBgColor(style, 'normal')
      : hover >= 1 ? resolveBgColor(style, 'hovered') : interpolateBgColor(style, 'normal', 'hovered', hover)
    const bg = disabled ? resolveBgColor(style, 'disabled')
      : pressProgress >= 1 ? resolveBgColor(style, 'pressed')
      : pressProgress > 0 ? lerpColor(base, resolveBgColor(style, 'pressed'), pressProgress) : base
    return { bg, pressProgress, hoverProgress: hover, controlSurface: policy.controlSurface }
  }

  onPointerDown(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this._interaction.isDisabled || !this.host.hitTest(event.position)) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(event)) return
    this._pendingGesture.resetPending()
    if (!this._interaction.press()) return
    this.host.requestFocus()
    this._pendingGesture.begin(event, this.host, { captureOnAccept: false })
    this._pressAnim.forward()
    this.host.markNeedsPaint()
  }

  onPointerUp(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this._interaction.isDisabled) return
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(event)) return
    const shouldClick = this._interaction.isPressed && this.host.hitTest(event.position)
    const wasPressed = this._interaction.release()
    this._pendingGesture.resolveTerminal(
      shouldClick ? 'accepted' : 'rejected',
      () => { if (wasPressed) this._pressAnim.reverse() },
      () => this.host.markNeedsPaint(),
      () => { if (shouldClick) this.host.onClick?.() },
    )
  }

  onPointerMove(event: PointerEvent): void {
    if (this._interaction.isDisabled) return
    const isHovered = this.host.hitTest(event.position)
    const hoverChanged = isHovered
      ? this._interaction.enterHover()
      : this._interaction.leaveHover()
    if (hoverChanged) {
      if (isHovered) {
        this._hoverAnim.forward()
        if (this.host.tooltip) TooltipService.currentOrNull?.show(this.host.tooltip, event.position)
      } else {
        this._hoverAnim.reverse()
        if (this.host.tooltip) TooltipService.currentOrNull?.hide()
      }
      this.host.markNeedsPaint()
    } else if (this._interaction.isHovered && this.host.tooltip) {
      TooltipService.currentOrNull?.updatePos(event.position)
    }
  }

  onPointerLeave(_event: PointerEvent): void {
    if (!this._interaction.leaveHover()) return
    this._hoverAnim.reverse()
    if (this.host.tooltip) TooltipService.currentOrNull?.hide()
    this.host.markNeedsPaint()
  }

  rejectGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    if (!this._pendingGesture.reject(pointerId, pointerType)) return
    if (this._interaction.release()) this._pressAnim.reverse()
    this.host.markNeedsPaint()
  }

  acceptGesture(pointerId: number, pointerType: 'mouse' | 'touch' | 'pen' = 'mouse'): void {
    this._pendingGesture.accept(pointerId, pointerType)
  }

  reset(): void {
    const wasHovered = this._interaction.isHovered
    const wasPressed = this._interaction.isPressed
    this._interaction.release()
    this._interaction.leaveHover()
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => { if (wasPressed) this._pressAnim.reverse() },
      () => { if (wasHovered) this._hoverAnim.reverse() },
      () => {
        if (wasHovered && this.host.tooltip) TooltipService.currentOrNull?.hide()
      },
      () => this.host.markNeedsPaint(),
    )
  }
}
