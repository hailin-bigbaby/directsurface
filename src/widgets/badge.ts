import { deriveComponentPolicy } from '../theme/component_policy'
import { lensFill, surfaceFinish } from '../rendering/surface_material'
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

// Grid cells borrow the row draw list and leave reflections to the row.
export function paintBadgeContent(context: PaintContext, options: PaintBadgeOptions, cell?: DrawList): void {
  const style = deriveBadgeStyle(context.theme)
  const paddingX = options.compact ? Math.max(4, style.paddingX - 2) : style.paddingX
  const status = style.statuses[options.status ?? 'normal']
  const appearance = options.appearance ?? 'subtle'
  const bg = appearance === 'filled' ? status.filledBg : status.subtleBg
  const border = appearance === 'filled' ? status.filledBorder : status.subtleBorder
  const preferred = appearance === 'filled' ? status.filledText : status.subtleText
  const text = options.backdrop || deriveComponentPolicy(context.theme).panel === 'elevated'
    ? ensureContrastColor(preferred, bg, 4.65, options.backdrop ?? context.theme.surfacePanel) : preferred
  const radius = Math.min(style.radius, options.rect.height / 2)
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
    cell ? { hairline: true } : surfaceFinish(context.theme, 'elevated') ?? { hairline: true },
  )

  if (options.dot && (options.value === undefined || options.value === null || options.value === '')) return

  const display = displayBadgeValue(options.value, options.max)
  if (!display) return
  const fontFamily = isNumericBadgeDisplay(options.value, display) ? style.numericFontFamily : style.fontFamily
  const dot = options.compact ? Math.max(6, style.dotSize - 2) : style.dotSize
  const leading = options.leadingDot && options.rect.width >= paddingX * 2 + dot + 12 ? dot + 4 : 0
  if (leading) {
    const x = options.rect.x + paddingX + dot / 2
    const y = options.rect.y + options.rect.height / 2
    if (!cell && deriveComponentPolicy(context.theme).indicator === 'lens' && typeof context.ctx.arc === 'function') {
      const ctx = context.ctx
      ctx.save()
      ctx.beginPath()
      ctx.arc(x, y, dot / 2, 0, Math.PI * 2)
      ctx.fillStyle = lensFill(ctx, y - dot / 2, dot, text, 'indicator')
      ctx.fill()
      ctx.restore()
    } else dl.fillCircle(x, y, dot / 2, text)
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
  value?: string | number
  status: BadgeStatus
  appearance: BadgeAppearance
  dot: boolean
  max: number
  compact: boolean

  constructor(options: {
    value?: string | number
    status?: BadgeStatus
    appearance?: BadgeAppearance
    dot?: boolean
    max?: number
    compact?: boolean
  }) {
    super()
    this.value = options.value
    this.status = options.status ?? 'normal'
    this.appearance = options.appearance ?? 'subtle'
    this.dot = options.dot ?? false
    this.max = options.max ?? 99
    this.compact = options.compact ?? false
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const metrics = measureBadgeLayout(context.theme, this.value, {
      status: this.status,
      appearance: this.appearance,
      dot: this.dot,
      max: this.max,
      compact: this.compact,
    })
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
      max: this.max,
      compact: this.compact,
      rect: { x: offset.x, y: offset.y, width: this.size.width, height: this.size.height },
    })
  }
}
