import { pointInRect } from '../core/geometry'
import type { Offset } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import { DrawList } from '../rendering/draw_list'
import { PaintContext } from '../rendering/paint_context'
import {
  blendColor,
  deriveTextInputStyle,
  resolveBgColor,
  type InteractionState,
  type TextInputStyleTokens,
} from '../theme/component_styles'
import { rgba, themeMetricSignature, type Color, type ResolvedTheme } from '../theme/theme'
import { paintIconGlyph, type IconName } from './icon'

export type FormFieldStatus = 'default' | 'success' | 'warning' | 'error'

export interface FormFieldShellMetrics {
  fieldHeight: number
  contentX: number
  contentY: number
  contentWidth: number
  contentHeight: number
}

export interface FormFieldRect {
  x: number
  y: number
  w: number
  h: number
}

export interface FormFieldInlineLayout {
  valueRect: FormFieldRect
  leadingTextRect: FormFieldRect | null
  leadingRect: FormFieldRect | null
  prefixRect: FormFieldRect | null
  suffixRect: FormFieldRect | null
  clearRect: FormFieldRect | null
  trailingRect: FormFieldRect | null
}

// A standalone paint can come directly from the owner instead of the themed parent.
// Keep the caller's colors and the same field metrics used for layout and hit testing.
export function formFieldPaintContext(context: PaintContext, layout: ResolvedTheme): PaintContext {
  const paint = context.theme
  if (paint === layout || themeMetricSignature(paint) === themeMetricSignature(layout)) return context
  const { fontSize, fontFamily, controlHeight, framePadding, itemSpacing, frameBorderSize, typography, radius } = layout
  return new PaintContext(context.ctx, {
    ...paint, fontSize, fontFamily, controlHeight, framePadding, itemSpacing, frameBorderSize, typography, radius,
  })
}

export function resolveFormFieldState(opts: {
  focused?: boolean
  hovered?: boolean
  disabled?: boolean
}): InteractionState {
  if (opts.disabled) return 'disabled'
  if (opts.focused) return 'focused'
  if (opts.hovered) return 'hovered'
  return 'normal'
}

export function resolveFormFieldTextColor(
  style: TextInputStyleTokens,
  disabled = false,
): Color {
  return disabled ? style.textDisabled : style.text
}

export function resolveFormFieldPlaceholderColor(
  style: TextInputStyleTokens,
  disabled = false,
): Color {
  return disabled ? style.textDisabled : style.placeholderText
}

export function resolveFormFieldDecorationColor(
  style: TextInputStyleTokens,
  disabled = false,
): Color {
  return disabled ? style.textDisabled : style.placeholderText
}

export function resolveFormFieldBorderColor(
  style: TextInputStyleTokens,
  state: InteractionState,
  status: FormFieldStatus = 'default',
): Color {
  if (state === 'disabled') return resolveBgColor(style.inputBorder, 'disabled')
  const statusColor = resolveFormFieldStatusBorder(style, status)
  if (!statusColor) return resolveBgColor(style.inputBorder, state)
  if (state === 'focused') return blendColor(statusColor, style.focusedBorder, 0.38)
  return statusColor
}

export function paintFormFieldShell(
  context: PaintContext,
  offset: Offset,
  width: number,
  fieldHeight: number,
  opts: {
    focused?: boolean
    hovered?: boolean
    disabled?: boolean
    status?: FormFieldStatus
  },
): FormFieldShellMetrics {
  const dl = new DrawList(context)
  return _paintFormFieldShell(dl, context, offset, width, fieldHeight, opts)
}

function _paintFormFieldShell(
  dl: DrawList,
  context: PaintContext,
  offset: Offset,
  width: number,
  fieldHeight: number,
  opts: {
    focused?: boolean
    hovered?: boolean
    disabled?: boolean
    status?: FormFieldStatus
  },
): FormFieldShellMetrics {
  const s = deriveTextInputStyle(context.theme)
  const state = resolveFormFieldState(opts)
  const borderColor = resolveFormFieldBorderColor(s, state, opts.status ?? 'default')

  const borderWidth = state === 'focused' ? 1.5 : Math.max(1, s.borderWidth)
  const fieldFill = resolveBgColor(s.inputBg, state)
  const isLightField = (fieldFill.r * 0.299 + fieldFill.g * 0.587 + fieldFill.b * 0.114) >= 140
  const showInsetTopEdge = state !== 'focused' && state !== 'disabled' && context.theme.contrastMode !== 'high' && fieldFill.a > 0
  dl.fillAndStrokeRect(
    offset.x,
    offset.y,
    width,
    fieldHeight,
    fieldFill,
    borderColor,
    borderWidth,
    s.borderRadius,
    {
      hairline: state !== 'focused',
      topHighlightColor: showInsetTopEdge
        ? (isLightField ? rgba(15, 23, 42, 0.042) : rgba(0, 0, 0, 0.22))
        : undefined,
    },
  )
  if (state === 'focused' && !opts.disabled) {
    dl.focusHalo(offset.x, offset.y, width, fieldHeight, borderColor, s.borderRadius, {
      ringWidth: 0,
      haloWidth: 3,
      haloAlpha: 0.16,
      inset: 0.5,
    })
  }

  return {
    fieldHeight,
    contentX: offset.x + s.padding,
    contentY: offset.y + s.padding,
    contentWidth: width - s.padding * 2,
    contentHeight: fieldHeight - s.padding * 2,
  }
}

export function layoutFormFieldInlineContent(
  style: TextInputStyleTokens,
  offset: Offset,
  width: number,
  fieldHeight: number,
  opts?: {
    leadingText?: string
    leadingIcon?: IconName
    reserveLeadingWidth?: number
    prefixText?: string
    suffixText?: string
    showClearButton?: boolean
    reserveTrailingWidth?: number
  },
): FormFieldInlineLayout {
  const gap = Math.max(4, Math.round(style.itemSpacing * 0.75))
  const centerY = offset.y + fieldHeight / 2
  const textY = centerY
  const clearSize = Math.min(fieldHeight, Math.max(style.fontSize, fieldHeight - style.padding * 2))
  const trailingWidth = Math.max(0, opts?.reserveTrailingWidth ?? 0)

  let right = offset.x + width - style.padding
  let trailingRect: FormFieldRect | null = null
  if (trailingWidth > 0) {
    trailingRect = {
      x: right - trailingWidth,
      y: offset.y + (fieldHeight - clearSize) / 2,
      w: trailingWidth,
      h: clearSize,
    }
    right = trailingRect.x - gap
  }

  let clearRect: FormFieldRect | null = null
  if (opts?.showClearButton) {
    clearRect = {
      x: right - clearSize,
      y: offset.y + (fieldHeight - clearSize) / 2,
      w: clearSize,
      h: clearSize,
    }
    right = clearRect.x - gap
  }

  let suffixRect: FormFieldRect | null = null
  if (opts?.suffixText) {
    const suffixWidth = TextMeasurer.measureWidth(opts.suffixText, style.fontSize, style.fontFamily)
    suffixRect = {
      x: right - suffixWidth,
      y: textY - style.lineHeight / 2,
      w: suffixWidth,
      h: style.lineHeight,
    }
    right = suffixRect.x - gap
  }

  let left = offset.x + style.padding

  let leadingTextRect: FormFieldRect | null = null
  if (opts?.leadingText || opts?.leadingIcon) {
    const leadingWidth = opts.leadingIcon
      ? style.fontSize
      : TextMeasurer.measureWidth(opts.leadingText!, style.fontSize, style.fontFamily)
    leadingTextRect = {
      x: left,
      y: textY - style.lineHeight / 2,
      w: leadingWidth,
      h: style.lineHeight,
    }
    left = leadingTextRect.x + leadingTextRect.w + gap
  }

  let leadingRect: FormFieldRect | null = null
  const leadingWidth = Math.max(0, opts?.reserveLeadingWidth ?? 0)
  if (leadingWidth > 0) {
    leadingRect = {
      x: left,
      y: offset.y + style.padding,
      w: leadingWidth,
      h: Math.max(0, fieldHeight - style.padding * 2),
    }
    left = leadingRect.x + leadingRect.w + gap
  }

  let prefixRect: FormFieldRect | null = null
  if (opts?.prefixText) {
    const prefixWidth = TextMeasurer.measureWidth(opts.prefixText, style.fontSize, style.fontFamily)
    prefixRect = {
      x: left,
      y: textY - style.lineHeight / 2,
      w: prefixWidth,
      h: style.lineHeight,
    }
    left = prefixRect.x + prefixRect.w + gap
  }

  return {
    valueRect: {
      x: left,
      y: offset.y + style.padding,
      w: Math.max(0, right - left),
      h: Math.max(0, fieldHeight - style.padding * 2),
    },
    leadingTextRect,
    leadingRect,
    prefixRect,
    suffixRect,
    clearRect,
    trailingRect,
  }
}

export function paintFormFieldInlineDecorations(
  context: PaintContext,
  layout: FormFieldInlineLayout,
  opts?: {
    leadingText?: string
    leadingIcon?: IconName
    prefixText?: string
    suffixText?: string
    showClearButton?: boolean
    clearButtonText?: string
    trailingIcon?: IconName
    trailingIconColor?: Color
    disabled?: boolean
  },
): void {
  const dl = new DrawList(context)
  const style = deriveTextInputStyle(context.theme)
  const color = resolveFormFieldDecorationColor(style, opts?.disabled ?? false)

  if (opts?.leadingIcon && layout.leadingTextRect) {
    const iconSize = Math.min(style.fontSize, layout.leadingTextRect.w, layout.leadingTextRect.h)
    paintIconGlyph(context, {
      name: opts.leadingIcon,
      x: layout.leadingTextRect.x + (layout.leadingTextRect.w - iconSize) / 2,
      y: layout.leadingTextRect.y + (layout.leadingTextRect.h - iconSize) / 2,
      size: iconSize,
      color,
    })
  } else if (opts?.leadingText && layout.leadingTextRect) {
    dl.fillText(
      opts.leadingText,
      layout.leadingTextRect.x,
      layout.leadingTextRect.y + layout.leadingTextRect.h / 2,
      color,
      style.fontSize,
      style.fontFamily,
      'left',
      'middle',
    )
  }
  if (opts?.prefixText && layout.prefixRect) {
    dl.fillText(
      opts.prefixText,
      layout.prefixRect.x,
      layout.prefixRect.y + layout.prefixRect.h / 2,
      color,
      style.fontSize,
      style.fontFamily,
      'left',
      'middle',
    )
  }
  if (opts?.suffixText && layout.suffixRect) {
    dl.fillText(
      opts.suffixText,
      layout.suffixRect.x,
      layout.suffixRect.y + layout.suffixRect.h / 2,
      color,
      style.fontSize,
      style.fontFamily,
      'left',
      'middle',
    )
  }
  if (opts?.showClearButton && layout.clearRect) {
    if (opts.clearButtonText) {
      dl.fillText(
        opts.clearButtonText,
        layout.clearRect.x + layout.clearRect.w / 2,
        layout.clearRect.y + layout.clearRect.h / 2,
        color,
        style.fontSize,
        style.fontFamily,
        'center',
        'middle',
      )
    } else {
      const iconSize = Math.min(style.fontSize, layout.clearRect.w, layout.clearRect.h)
      paintIconGlyph(context, {
        name: 'close',
        x: layout.clearRect.x + (layout.clearRect.w - iconSize) / 2,
        y: layout.clearRect.y + (layout.clearRect.h - iconSize) / 2,
        size: iconSize,
        color,
      })
    }
  }
  if (opts?.trailingIcon && layout.trailingRect) {
    const iconSize = Math.min(style.fontSize, layout.trailingRect.w, layout.trailingRect.h)
    paintIconGlyph(context, {
      name: opts.trailingIcon,
      x: layout.trailingRect.x + (layout.trailingRect.w - iconSize) / 2,
      y: layout.trailingRect.y + (layout.trailingRect.h - iconSize) / 2,
      size: iconSize,
      color: opts.trailingIconColor ?? color,
    })
  }
}

export function pointInFormFieldRect(rect: FormFieldRect | null, point: Offset): boolean {
  return !!rect && pointInRect(point, rect)
}

function resolveFormFieldStatusBorder(
  style: TextInputStyleTokens,
  status: FormFieldStatus,
): Color | null {
  switch (status) {
    case 'success': return style.successBorder
    case 'warning': return style.warningBorder
    case 'error': return style.errorBorder
    default: return null
  }
}
