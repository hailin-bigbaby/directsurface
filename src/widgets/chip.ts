import { surfaceFinish } from '../rendering/surface_material'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import { DrawList } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset, Rect } from '../core/render_object'
import { RenderObject, constrainSize } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import {
  deriveBadgeStyle, deriveChipStyle, ensureContrastColor,
  resolveBgColor,
  resolveTextColor,
} from '../theme/component_styles'
import { lerpColor, type Color, type ResolvedTheme } from '../theme/theme'
import { paintIconGlyph } from './icon'
import { FocusableControl, paintFocusRing } from './focusable_control'
import { FocusManager } from '../core/focus_manager'

export interface ChipLayoutMetrics {
  width: number
  height: number
  removeRect: Rect | null
}

export interface MeasureChipOptions {
  removable?: boolean
  height?: number
}

export type ChipTone = 'neutral' | 'primary' | 'violet' | 'success' | 'warning' | 'danger'

export interface PaintChipOptions {
  tone?: ChipTone
  backdrop?: Color
  label: string
  rect: Rect
  removable?: boolean
  selected?: boolean
  disabled?: boolean
  hovered?: boolean
  pressed?: boolean
  removeHovered?: boolean
  removePressed?: boolean
  centerLabel?: boolean
  focused?: boolean
}

function removeTarget(theme: ResolvedTheme, width: number, height: number): Rect {
  const { closeIconSize, paddingX, closeGap } = deriveChipStyle(theme)
  const margin = Math.max(0, Math.min(3, closeGap, paddingX))
  const w = Math.min(width, closeIconSize + 2 * margin)
  const h = Math.min(height, closeIconSize + 2 * margin)
  const x = Math.max(0, width - paddingX - closeIconSize - margin)
  return { x, y: (height - h) / 2, width: w, height: h }
}

export function measureChipLayout(
  theme: ResolvedTheme,
  label: string,
  options: MeasureChipOptions = {},
): ChipLayoutMetrics {
  const style = deriveChipStyle(theme)
  const height = options.height ?? style.height
  const labelWidth = Math.ceil(TextMeasurer.measureWidth(label, style.fontSize, style.fontFamily))
  const removableWidth = options.removable ? style.closeGap + style.closeIconSize : 0
  const width = labelWidth + style.paddingX * 2 + removableWidth
  const removeRect = options.removable ? removeTarget(theme, width, height) : null
  return { width, height, removeRect }
}

export function paintChip(
  context: PaintContext,
  options: PaintChipOptions,
): { removeRect: Rect | null } {
  return paintChipContent(context, options)
}

export function paintChipContent(context: PaintContext, options: PaintChipOptions, cell?: DrawList): { removeRect: Rect | null } {
  const style = deriveChipStyle(context.theme)
  const dl = cell ?? new DrawList(context)
  const pressed = options.removePressed || options.pressed
  const hovered = options.hovered || options.removeHovered
  const state = {
    disabled: options.disabled,
    selected: options.selected,
    pressed,
    hovered,
    focused: options.focused && FocusManager.keyboardFocusVisible,
  }
  const bgSet = options.selected ? style.selectedBg : style.defaultBg
  const { theme } = context
  const tone = options.tone
  const semantic = !options.disabled && theme.contrastMode !== 'high' && tone && tone !== 'neutral' ? tone : undefined
  const status = semantic && semantic !== 'violet' ? deriveBadgeStyle(theme).statuses[semantic] : undefined
  const ink = semantic === 'violet' ? lerpColor(theme.textAccent, theme.accentDanger, 0.4) : status?.subtleText
  const bg = !ink ? resolveBgColor(bgSet, state)
    : !hovered && !pressed && status ? status.subtleBg
    : lerpColor(status?.subtleBg ?? theme.surfacePanel, ink, pressed ? 0.23 : hovered ? 0.15 : 0.14)
  const border = !ink ? resolveBgColor(style.borderColor, state)
    : status && !hovered ? status.subtleBorder : { ...ink, a: hovered ? 0.62 : 0.32 }
  const preferred = ink ?? resolveTextColor(style.textColor, state)
  const textColor = (ink || options.backdrop || options.selected) && !options.disabled
    ? ensureContrastColor(preferred, bg, 4.65, options.backdrop ?? theme.surfacePanel) : preferred
  const radius = Math.min(ink ? theme.frameRounding : style.radius, options.rect.height / 2)

  dl.fillAndStrokeRect(
    options.rect.x,
    options.rect.y,
    options.rect.width,
    options.rect.height,
    bg,
    border,
    options.removePressed ? 1.5 : style.borderWidth,
    radius,
    cell ? undefined : surfaceFinish(context.theme, pressed ? 'inset' : 'elevated', options.disabled),
  )

  const textX = options.centerLabel
    ? options.rect.x + options.rect.width / 2
    : options.rect.x + style.paddingX
  const target = options.removable ? removeTarget(theme, options.rect.width, options.rect.height) : null
  const icon = target ? Math.min(style.closeIconSize, target.width, target.height) : 0
  const removeRect = target && icon > 0 ? {
    x: options.rect.x + target.x + (target.width - icon) / 2,
    y: options.rect.y + target.y + (target.height - icon) / 2,
    width: icon,
    height: icon,
  } : null
  const removeReservedWidth = removeRect
    ? Math.max(0, options.rect.x + options.rect.width - (removeRect.x - style.closeGap))
    : 0
  const labelMaxWidth = options.centerLabel
    ? Math.max(0, options.rect.width - style.paddingX * 2 - removeReservedWidth)
    : Math.max(0, (removeRect ? removeRect.x - style.closeGap : options.rect.x + options.rect.width - style.paddingX) - textX)
  paintSingleLineText(dl, {
    text: options.label,
    x: textX,
    y: options.rect.y + options.rect.height / 2,
    maxWidth: labelMaxWidth,
    color: textColor,
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    align: options.centerLabel ? 'center' : 'left',
  })

  if (removeRect) {
    const feedback = !options.disabled && theme.contrastMode !== 'high'
    if (feedback && (options.removeHovered || options.removePressed)) {
      const radius = Math.min(removeRect.width / 2 + 2, options.rect.height / 2 - 1)
      if (radius > 0) dl.fillCircle(removeRect.x + removeRect.width / 2, removeRect.y + removeRect.height / 2,
        radius, { ...textColor, a: options.removePressed ? 0.21 : 0.12 })
    }
    paintIconGlyph(context, {
      name: 'close',
      x: removeRect.x,
      y: removeRect.y,
      size: removeRect.width,
      color: !feedback && !ink && (options.removeHovered || options.removePressed) ? border : textColor,
    })
  }

  if (options.focused && !options.disabled) {
    paintFocusRing(
      dl,
      style.focusedBorder,
      options.rect.x,
      options.rect.y,
      options.rect.width,
      options.rect.height,
      radius, bg,
    )
  }

  if (!target || !removeRect) return { removeRect: null }
  return { removeRect: { ...target, x: options.rect.x + target.x, y: options.rect.y + target.y } }
}

export class RenderChip extends FocusableControl implements InteractiveRenderObject {
  static override debugTypeName = 'RenderChip'
  label: string
  readonly tone?: ChipTone
  selected: boolean
  removable: boolean
  onClick?: () => void
  onRemove?: () => void

  private _hovered = false
  private _pressed = false
  private _hoveredRemove = false
  private _pressedRemove = false

  constructor(options: {
    label: string
    tone?: ChipTone
    selected?: boolean
    removable?: boolean
    disabled?: boolean
    onClick?: () => void
    onRemove?: () => void
  }) {
    super({ disabled: options.disabled ?? false })
    this.label = options.label
    this.tone = options.tone
    this.selected = options.selected ?? false
    this.removable = options.removable ?? false
    this.onClick = options.onClick
    this.onRemove = options.onRemove
  }

  get disabled(): boolean {
    return this.isDisabled
  }

  set disabled(disabled: boolean) {
    if (!this.setDisabledState(disabled)) this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const metrics = measureChipLayout(context.theme, this.label, { removable: this.removable })
    this.size = constrainSize(constraints, {
      width: metrics.width,
      height: metrics.height,
    })
  }

  performPaint(context: PaintContext, offset: Offset): void {
    paintChip(context, {
      label: this.label,
      tone: this.tone,
      rect: { x: offset.x, y: offset.y, width: this.size.width, height: this.size.height },
      removable: this.removable,
      selected: this.selected,
      disabled: this.disabled,
      hovered: this._hovered,
      pressed: this._pressed,
      removeHovered: this._hoveredRemove,
      removePressed: this._pressedRemove,
      focused: this.isFocused,
    })
  }

  onPointerDown(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this.disabled || !this.hitTest(event.position)) return
    this.requestFocus()
    this._pressed = true
    this._pressedRemove = this._hitRemove(event.position)
    this.markNeedsPaint()
  }

  onPointerMove(event: PointerEvent): void {
    if (this.disabled) return
    const hovered = this.hitTest(event.position)
    const hoveredRemove = hovered && this._hitRemove(event.position)
    if (
      hovered === this._hovered &&
      hoveredRemove === this._hoveredRemove
    ) return
    this._hovered = hovered
    this._hoveredRemove = hoveredRemove
    this.markNeedsPaint()
  }

  onPointerUp(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (!this._pressed) return
    const activate = this.hitTest(event.position)
    const remove = this._pressedRemove && this._hitRemove(event.position)
    this._pressed = false
    this._pressedRemove = false
    this.markNeedsPaint()
    if (!activate || this.disabled) return
    if (remove && this.removable) {
      this.onRemove?.()
      return
    }
    this.onClick?.()
  }

  onPointerCancel(_event: PointerEvent): void {
    if (!this._pressed && !this._hovered && !this._hoveredRemove && !this._pressedRemove) return
    this._pressed = false
    this._pressedRemove = false
    this._hovered = false
    this._hoveredRemove = false
    this.markNeedsPaint()
  }

  onPointerLeave(_event: PointerEvent): void {
    if (!this._hovered && !this._hoveredRemove) return
    this._hovered = false
    this._hoveredRemove = false
    this.markNeedsPaint()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.disabled) return false
    if ((event.key === 'Backspace' || event.key === 'Delete') && this.removable) {
      event.preventDefault()
      this.onRemove?.()
      return true
    }
    if (event.key !== 'Enter' && event.key !== ' ') return false
    event.preventDefault()
    this.onClick?.()
    return true
  }

  protected override onDisabledStateChanged(_disabled: boolean): void {
    this._pressed = false
    this._pressedRemove = false
    this._hovered = false
    this._hoveredRemove = false
  }

  private _hitRemove(position: Offset): boolean {
    if (!this.removable) return false
    const target = removeTarget(this.currentTheme, this.size.width, this.size.height)
    const x = position.x - this.globalOffset.x
    const y = position.y - this.globalOffset.y
    return x >= target.x && x <= target.x + target.width && y >= target.y && y <= target.y + target.height
  }
}
