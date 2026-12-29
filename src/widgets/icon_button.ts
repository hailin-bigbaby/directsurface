import type { MouseCursor } from '../core/mouse_cursor'
import type { RenderBoxOptions } from '../layout/render_box'
import { AnimationController } from '../animation/animation_controller'
import { Curves } from '../animation/curves'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { ButtonPointerInteraction } from './button_pointer_interaction'
import { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { RenderObject } from '../core/render_object'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import {
  deriveButtonStyle,
  type ButtonVariant,
  interpolateBgColor,
  resolveBgColor,
  resolveTextColor,
} from '../theme/component_styles'
import { resolveThemeMotion } from '../theme/theme'
import { FocusableControl, paintFocusRing, type ControlInteractionSnapshot } from './focusable_control'
import { type IconName, paintIconGlyph } from './icon'
import { paintControlSurface, surfacePaintBounds } from './surface_appearance'
import { TooltipService } from './tooltip'

export type IconButtonVariant = Extract<ButtonVariant, 'default' | 'text'>

export class RenderIconButton extends FocusableControl implements InteractiveRenderObject, GestureArenaMember {
  static override debugTypeName = 'RenderIconButton'
  override get paintBounds() {
    return surfacePaintBounds(super.paintBounds)
  }

  icon: IconName
  onClick?: () => void
  tooltip: string

  private _disabled: boolean
  private _variant: IconButtonVariant
  private _buttonSize?: number
  private _iconSize?: number
  private _hoverAnim: AnimationController
  private _pressAnim: AnimationController
  private readonly _pointer: ButtonPointerInteraction
  private readonly _pendingGesture = new PendingPointerGesture()

  constructor(options: RenderBoxOptions & {
    cursor?: MouseCursor
    icon: IconName
    onClick?: () => void
    tooltip?: string
    disabled?: boolean
    size?: number
    iconSize?: number
    variant?: IconButtonVariant
  }) {
    super(options)
    this.icon = options.icon
    this.onClick = options.onClick
    this.tooltip = options.tooltip ?? ''
    if (options.cursor !== undefined) this.cursor = options.cursor
    this._disabled = options.disabled ?? false
    this._variant = options.variant ?? 'default'
    this._buttonSize = options.size
    this._iconSize = options.iconSize
    this._hoverAnim = new AnimationController({ duration: 120, curve: Curves.easeOut })
    this._pressAnim = new AnimationController({ duration: 80, curve: Curves.easeOut })
    this._pointer = new ButtonPointerInteraction(this, this._interaction, this._pendingGesture, this._hoverAnim, this._pressAnim)
    this._hoverAnim.addListener(() => this.markNeedsPaint())
    this._pressAnim.addListener(() => this.markNeedsPaint())
  }

  get disabled(): boolean {
    return this._disabled
  }

  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    if (!this.setDisabledState(value)) this.markNeedsPaint()
  }

  get variant(): IconButtonVariant {
    return this._variant
  }

  set variant(value: IconButtonVariant) {
    if (this._variant === value) return
    this._variant = value
    this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = deriveButtonStyle(context.theme, this._variant)
    const edge = this._buttonSize ?? Math.max(style.fontSize + style.paddingV * 2, style.fontSize + style.paddingH * 2)
    const width = Math.max(constraints.minWidth, Math.min(constraints.maxWidth, edge))
    const height = Math.max(constraints.minHeight, Math.min(constraints.maxHeight, edge))
    this.size = { width, height }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const motion = resolveThemeMotion(context.theme)
    this._hoverAnim.duration = motion.fastDuration
    this._pressAnim.duration = motion.fastDuration
    const style = deriveButtonStyle(context.theme, this._variant)
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width, height } = this.size

    const hoverBg = this._interaction.isHovered
      ? resolveBgColor(style, 'hovered')
      : this._hoverAnim.value > 0
        ? interpolateBgColor(style, 'normal', 'hovered', this._hoverAnim.value)
        : resolveBgColor(style, 'normal')
    const bg = this._interaction.isDisabled
      ? resolveBgColor(style, 'disabled')
      : this._interaction.isPressed
        ? resolveBgColor(style, 'pressed')
        : hoverBg
    const isBorderlessVariant = this._variant === 'text'
    paintControlSurface(
      dl,
      { x, y, width, height },
      {
        background: bg,
        border: style.borderColor,
        borderWidth: style.borderWidth,
        borderRadius: style.borderRadius,
      },
      {
        interactive: !isBorderlessVariant,
        pressed: this._interaction.isPressed,
        disabled: this._interaction.isDisabled,
        highContrast: context.theme.contrastMode === 'high',
      },
    )
    if (this.isFocused && !this.isDisabled) {
      paintFocusRing(dl, style.focusedBorder, x, y, width, height, style.borderRadius)
    }

    const iconSize = this._iconSize ?? Math.max(12, style.fontSize * 0.95)
    const iconX = x + (width - iconSize) / 2
    const iconY = y + (height - iconSize) / 2
    const iconColor = this._variant === 'text'
      ? this._interaction.isDisabled
        ? context.theme.textDisabled
        : this._interaction.isHovered || this._interaction.isPressed || this.isFocused
          ? context.theme.textPrimary
          : context.theme.textSecondary
      : resolveTextColor(style, this._interaction.isDisabled ? 'disabled' : 'normal')
    paintIconGlyph(context, {
      name: this.icon,
      x: iconX,
      y: iconY,
      size: iconSize,
      color: iconColor,
    })
  }

  onPointerDown(event: PointerEvent): void {
    this._pointer.onPointerDown(event)
  }

  onPointerUp(event: PointerEvent): void {
    this._pointer.onPointerUp(event)
  }

  onPointerMove(event: PointerEvent): void {
    this._pointer.onPointerMove(event)
  }

  onPointerCancel(event: PointerEvent): void {
    if (this._pendingGesture.hasOwner && !this._pendingGesture.owns(event)) return
    this._resetInteraction()
  }

  onPointerLeave(_event: PointerEvent): void {
    this._pointer.onPointerLeave(_event)
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled) return false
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

  private _resetInteraction(): void {
    this._pointer.reset()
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

  override dispose(): void {
    this._pendingGesture.resolveTerminal(
      'rejected',
      () => {
        if (this._interaction.isHovered && this.tooltip) TooltipService.currentOrNull?.hide()
      },
      () => this._hoverAnim.dispose(),
      () => this._pressAnim.dispose(),
      () => super.dispose(),
      () => { this.onClick = undefined },
    )
  }
}
