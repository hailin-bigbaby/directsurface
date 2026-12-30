import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import { memoizeThemeRecipe } from '../theme/recipe_cache'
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
import { lerpColor, rgba, type Color, type ResolvedTheme } from '../theme/theme'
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
  showCheck?: boolean
  compact?: boolean
}

export type ChipTone = 'neutral' | 'primary' | 'violet' | 'success' | 'warning' | 'danger'

const chipInks = memoizeThemeRecipe(theme => {
  const status = deriveBadgeStyle(theme).statuses
  const dark = theme.surfacePanel.g < 128
  return {
    primary: status.primary.subtleText,
    violet: dark ? rgba(191, 166, 251) : rgba(105, 64, 180),
    success: lerpColor(theme.accentSuccess, theme.textAccent, .32),
    warning: status.warning.subtleText,
    danger: status.danger.subtleText,
  }
})

export interface PaintChipOptions {
  showCheck?: boolean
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

export function chipRemoveTarget(theme: ResolvedTheme, width: number, height: number): Rect | null {
  if (Math.min(width, height) < 4) return null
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
  const height = options.height ?? (options.compact ? Math.max(style.fontSize + 6, style.height - 4) : style.height)
  const labelWidth = Math.ceil(TextMeasurer.measureWidth(label, style.fontSize, style.fontFamily))
  const removableWidth = options.removable ? style.closeGap + style.closeIconSize : 0
  const checkWidth = options.showCheck && !options.removable ? style.fontSize + style.closeGap : 0
  const width = labelWidth + style.paddingX * 2 + removableWidth + checkWidth + 2
  const removeRect = options.removable ? chipRemoveTarget(theme, width, height) : null
  return { width, height, removeRect }
}

export function paintChip(
  context: PaintContext,
  options: PaintChipOptions,
): { removeRect: Rect | null } {
  return paintChipContent(context, options)
}

export function paintChipContent(context: PaintContext, options: PaintChipOptions, cell?: DrawList): { removeRect: Rect | null } {
  if (options.rect.width <= 0 || options.rect.height <= 0) return { removeRect: null }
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
  const { theme } = context
  const backdrop = options.backdrop ?? context.surface.background
  const semantic = options.tone && options.tone !== 'neutral' ? options.tone : undefined
  const check = options.selected && options.showCheck && !options.removable
  const high = theme.contrastMode === 'high'
  let bg = resolveBgColor(options.selected ? style.selectedBg : style.defaultBg, state)
  let border = resolveBgColor(style.borderColor, state)
  let preferred = resolveTextColor(style.textColor, state)
  if (!high && !options.disabled) {
    const accent = semantic ? chipInks(theme)[semantic] : options.selected ? theme.textAccent : theme.textSecondary
    const tint = options.selected ? (check ? .16 : .12) : semantic ? .095 : .075
    const emphasis = options.pressed ? .12 : options.hovered ? .055 : 0
    bg = lerpColor(backdrop, accent, tint + emphasis)
    border = { ...accent, a: (check ? .52 : options.selected ? .34 : semantic ? .23 : .18) + emphasis * 2 }
    preferred = semantic || options.selected ? accent : theme.textPrimary
  }
  const textColor = options.disabled ? preferred : ensureContrastColor(preferred, bg, 4.65, backdrop)
  const radius = Math.min(style.radius, options.rect.height / 2)
  dl.fillAndStrokeRect(options.rect.x, options.rect.y, options.rect.width, options.rect.height,
    bg, border, style.borderWidth, radius, { hairline: true })

  const target = options.removable ? chipRemoveTarget(theme, options.rect.width, options.rect.height) : null
  const icon = target ? Math.min(style.closeIconSize, target.width, target.height) : 0
  const removeRect = target && icon > 0 ? {
    x: options.rect.x + target.x + (target.width - icon) / 2,
    y: options.rect.y + target.y + (target.height - icon) / 2,
    width: icon,
    height: icon,
  } : null
  const left = options.rect.x + style.paddingX
  const right = removeRect ? removeRect.x - style.closeGap : options.rect.x + options.rect.width - style.paddingX
  const fitsText = options.rect.height >= style.fontSize
  const checkWidth = fitsText && check && right - left >= style.fontSize ? style.fontSize + style.closeGap : 0
  if (checkWidth) {
    paintIconGlyph(context, {
      name: 'check', x: left, y: options.rect.y + (options.rect.height - style.fontSize) / 2,
      size: style.fontSize, color: textColor,
    })
  }
  const labelMaxWidth = Math.max(0, right - left - checkWidth)
  const textX = left + checkWidth + (options.centerLabel ? labelMaxWidth / 2 : 0)
  if (fitsText) paintSingleLineText(dl, {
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
    const feedback = !options.disabled && !high
    if (feedback && (options.removeHovered || options.removePressed)) {
      const radius = Math.min(removeRect.width / 2 + 2, Math.min(options.rect.width, options.rect.height) / 2 - 1)
      if (radius > 0) dl.fillCircle(removeRect.x + removeRect.width / 2, removeRect.y + removeRect.height / 2,
        radius, { ...textColor, a: options.removePressed ? 0.21 : 0.12 })
    }
    paintIconGlyph(context, {
      name: 'close',
      x: removeRect.x,
      y: removeRect.y,
      size: removeRect.width,
      strokeWidth: options.removeHovered || options.removePressed ? 2 : 1.65,
      color: textColor,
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
  private _label: string
  readonly tone?: ChipTone
  readonly compact: boolean
  private _selected: boolean
  private _removable: boolean
  private _pointer?: PointerKey
  onClick?: () => void
  onRemove?: () => void

  private _hovered = false
  private _hoveredRemove = false
  private _pressedRemove = false

  constructor(options: {
    label: string
    tone?: ChipTone
    compact?: boolean
    selected?: boolean
    removable?: boolean
    disabled?: boolean
    onClick?: () => void
    onRemove?: () => void
  }) {
    super({ disabled: options.disabled ?? false })
    this._label = options.label
    this.compact = options.compact ?? false
    this.tone = options.tone
    this._selected = options.selected ?? false
    this._removable = options.removable ?? false
    this.onClick = options.onClick
    this.onRemove = options.onRemove
  }

  get label() { return this._label }
  set label(value: string) {
    if (this._label === value) return
    this._label = value
    this.markNeedsLayout()
  }

  get selected() { return this._selected }
  set selected(value: boolean) {
    if (this._selected === value) return
    this._selected = value
    if (this.removable) this.markNeedsPaint()
    else this.markNeedsLayout()
  }

  get removable() { return this._removable }
  set removable(value: boolean) {
    if (this._removable === value) return
    this._removable = value
    this._resetPointer()
    this.markNeedsLayout()
  }

  get disabled(): boolean {
    return this.isDisabled
  }

  set disabled(disabled: boolean) {
    if (!this.setDisabledState(disabled)) this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const metrics = measureChipLayout(context.theme, this.label, { removable: this.removable, showCheck: this.selected, compact: this.compact })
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
      showCheck: this.selected,
      disabled: this.disabled,
      hovered: this._hovered,
      pressed: this._pointer !== undefined && !this._pressedRemove,
      removeHovered: this._hoveredRemove,
      removePressed: this._pressedRemove,
      focused: this.isFocused,
    })
  }

  onPointerDown(event: PointerEvent): void {
    if (this._pointer || !isPrimaryPointerButton(event) || this.disabled || !this.hitTest(event.position)) return
    this.requestFocus()
    if (this.disabled || !this.visible) return
    this._pointer = pointerKey(event)
    this._pressedRemove = this._hitRemove(event.position)
    this.markNeedsPaint()
  }

  onPointerMove(event: PointerEvent): void {
    if (this.disabled || (this._pointer && this._pointer !== pointerKey(event))) return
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
    if (!isPrimaryPointerButton(event) || this._pointer !== pointerKey(event)) return
    const remove = this._pressedRemove
    this._pointer = undefined
    this._pressedRemove = false
    this.markNeedsPaint()
    if (this.disabled || !this.hitTest(event.position) || remove !== this._hitRemove(event.position)) return
    if (remove) this.onRemove?.()
    else this.onClick?.()
  }

  onPointerCancel(event: PointerEvent): void {
    if (this._pointer && this._pointer !== pointerKey(event)) return
    if (!this._pointer && !this._hovered && !this._hoveredRemove) return
    this._resetPointer()
    this.markNeedsPaint()
  }

  onPointerLeave(event: PointerEvent): void {
    this.onPointerCancel(event)
  }

  protected override onVisibilityChanged(visible: boolean): void {
    if (!visible) this._resetPointer()
    super.onVisibilityChanged(visible)
  }

  override detach(): void {
    this._resetPointer()
    super.detach()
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
    this._resetPointer()
  }

  private _resetPointer(): void {
    this._pointer = undefined
    this._pressedRemove = false
    this._hovered = false
    this._hoveredRemove = false
  }

  private _hitRemove(position: Offset): boolean {
    if (!this.removable) return false
    const target = chipRemoveTarget(this.currentTheme, this.size.width, this.size.height)
    if (!target) return false
    const x = position.x - this.globalOffset.x
    const y = position.y - this.globalOffset.y
    return x >= target.x && x <= target.x + target.width && y >= target.y && y <= target.y + target.height
  }
}
