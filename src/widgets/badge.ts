import { DrawList } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset, Rect } from '../core/render_object'
import { RenderObject, constrainSize } from '../core/render_object'
import { RenderBox } from '../layout/render_box'
import { TextMeasurer } from '../core/text_measurer'
import {
  deriveBadgeStyle, ensureContrastColor,
  type BadgeStatus,
  type BadgeAppearance,
} from '../theme/component_styles'
import { type Color, type ResolvedTheme } from '../theme/theme'

export interface BadgeLayoutMetrics {
  width: number
  height: number
}

export interface MeasureBadgeOptions {
  status?: BadgeStatus
  appearance?: BadgeAppearance
  dot?: boolean
  leadingDot?: boolean
  max?: number
  compact?: boolean
}

export interface PaintBadgeOptions extends MeasureBadgeOptions {
  backdrop?: Color
  value?: string | number
  rect: Rect
}

function displayBadgeValue(value: string | number | undefined, max = 99): string {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'number' && Number.isFinite(value) && value > max) return `${max}+`
  return String(value)
}

function isNumericBadgeDisplay(value: string | number | undefined, display: string): boolean {
  return typeof value === 'number' || /^[\d.,+%+-]+$/.test(display)
}

export function measureBadgeLayout(
  theme: ResolvedTheme,
  value?: string | number,
  options: MeasureBadgeOptions = {},
): BadgeLayoutMetrics {
  const style = deriveBadgeStyle(theme)
  const minHeight = options.compact ? Math.max(14, style.minHeight - 4) : style.minHeight
  const minWidth = options.compact ? Math.max(14, style.minWidth - 4) : style.minWidth
  const paddingX = options.compact ? Math.max(4, style.paddingX - 2) : style.paddingX
  const dotSize = options.compact ? Math.max(6, style.dotSize - 2) : style.dotSize
  if (options.dot && (value === undefined || value === null || value === '')) {
    return { width: dotSize, height: dotSize }
  }
  const text = displayBadgeValue(value, options.max)
  const fontFamily = isNumericBadgeDisplay(value, text) ? style.numericFontFamily : style.fontFamily
  const textWidth = Math.ceil(TextMeasurer.measureWidth(text, style.fontSize, fontFamily, style.fontWeight))
  return {
    width: Math.max(minWidth, textWidth + paddingX * 2 + (options.leadingDot ? dotSize + 4 : 0)),
    height: minHeight,
  }
}

export function paintBadge(context: PaintContext, options: PaintBadgeOptions): void {
  paintBadgeContent(context, options)
}

// Grid cells borrow the row draw list. Both paths use the same lightweight finish.
export function paintBadgeContent(context: PaintContext, options: PaintBadgeOptions, cell?: DrawList): void {
  if (options.rect.width <= 0 || options.rect.height <= 0) return
  const style = deriveBadgeStyle(context.theme)
  const paddingX = options.compact ? Math.max(4, style.paddingX - 2) : style.paddingX
  const status = style.statuses[options.status ?? 'normal']
  const appearance = options.appearance ?? 'subtle'
  const bg = appearance === 'filled' ? status.filledBg : status.subtleBg
  const border = appearance === 'filled' ? status.filledBorder : status.subtleBorder
  const preferred = appearance === 'filled' ? status.filledText : status.subtleText
  const dotOnly = options.dot && (options.value === undefined || options.value === null || options.value === '')
  const radius = dotOnly ? Math.min(options.rect.width, options.rect.height) / 2 : Math.min(style.radius, options.rect.height / 2)
  const dl = cell ?? new DrawList(context)

  dl.fillAndStrokeRect(
    options.rect.x,
    options.rect.y,
    options.rect.width,
    options.rect.height,
    bg,
    border,
    style.borderWidth,
    radius,
    { hairline: true },
  )

  if (dotOnly || options.rect.height < style.fontSize) return
  const text = ensureContrastColor(preferred, bg, 4.65, options.backdrop ?? context.surface.background)

  const display = displayBadgeValue(options.value, options.max)
  if (!display) return
  const fontFamily = isNumericBadgeDisplay(options.value, display) ? style.numericFontFamily : style.fontFamily
  const dot = options.compact ? Math.max(6, style.dotSize - 2) : style.dotSize
  const leading = options.leadingDot && options.rect.width > paddingX * 2 + dot + 4 ? dot + 4 : 0
  if (leading) {
    const x = options.rect.x + paddingX + dot / 2
    const y = options.rect.y + options.rect.height / 2
    dl.fillCircle(x, y, Math.min(dot / 2, options.rect.height / 2), text)
  }
  paintSingleLineText(dl, {
    text: display,
    x: options.rect.x + (options.rect.width + leading) / 2,
    y: options.rect.y + options.rect.height / 2,
    maxWidth: Math.max(0, options.rect.width - paddingX * 2 - leading),
    color: text,
    fontSize: style.fontSize,
    fontFamily,
    fontWeight: style.fontWeight,
    align: 'center',
  })
}

export class RenderBadge extends RenderBox {
  static override debugTypeName = 'RenderBadge'
  private _value?: string | number
  private _status: BadgeStatus
  private _appearance: BadgeAppearance
  private _dot: boolean
  private _leadingDot: boolean
  private _max: number
  private _compact: boolean

  constructor(options: MeasureBadgeOptions & { value?: string | number }) {
    super()
    this._value = options.value
    this._status = options.status ?? 'normal'
    this._appearance = options.appearance ?? 'subtle'
    this._leadingDot = options.leadingDot ?? false
    this._dot = options.dot ?? false
    this._max = options.max ?? 99
    this._compact = options.compact ?? false
  }

  get value() { return this._value }
  set value(value: string | number | undefined) {
    if (this._value === value) return
    this._value = value
    this.markNeedsLayout()
  }

  get status() { return this._status }
  set status(value: BadgeStatus) {
    if (this._status === value) return
    this._status = value
    this.markNeedsPaint()
  }

  get appearance() { return this._appearance }
  set appearance(value: BadgeAppearance) {
    if (this._appearance === value) return
    this._appearance = value
    this.markNeedsPaint()
  }

  get dot() { return this._dot }
  set dot(value: boolean) {
    if (this._dot === value) return
    this._dot = value
    this.markNeedsLayout()
  }

  get leadingDot() { return this._leadingDot }
  set leadingDot(value: boolean) {
    if (this._leadingDot === value) return
    this._leadingDot = value
    this.markNeedsLayout()
  }

  get max() { return this._max }
  set max(value: number) {
    if (this._max === value) return
    this._max = value
    this.markNeedsLayout()
  }

  get compact() { return this._compact }
  set compact(value: boolean) {
    if (this._compact === value) return
    this._compact = value
    this.markNeedsLayout()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const metrics = measureBadgeLayout(context.theme, this.value, this)
    this.size = constrainSize(constraints, {
      width: metrics.width,
      height: metrics.height,
    })
  }

  performPaint(context: PaintContext, offset: Offset): void {
    paintBadge(context, {
      value: this.value,
      status: this.status,
      appearance: this.appearance,
      dot: this.dot,
      leadingDot: this.leadingDot,
      max: this.max,
      compact: this.compact,
      rect: { x: offset.x, y: offset.y, width: this.size.width, height: this.size.height },
    })
  }
}
