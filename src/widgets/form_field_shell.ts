import { focusStrokeWidth, focusStyle } from '../theme/focus_style'
import { deriveControlFinish } from '../theme/control_finish'
import { deriveComponentPolicy } from '../theme/component_policy'
import { surfaceFinish } from '../rendering/surface_material'
import { pointInRect } from '../core/geometry'
import type { Offset, Rect, RenderObject } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import {
  blendColor,
  deriveTextInputStyle,
  resolveBgColor,
  type InteractionState,
  type TextInputStyleTokens,
} from '../theme/component_styles'
import { rgba, themeMetricSignature, type Color, type ResolvedTheme } from '../theme/theme'
import { paintIconGlyph, type IconName } from './icon'

export type FormFieldTextAlign = 'left' | 'center' | 'right'
export type FormFieldStatus = 'default' | 'success' | 'warning' | 'error'

export interface FormFieldShellMetrics {
  borderWidth: number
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
  prefixIconRect?: FormFieldRect | null
  suffixIconRect?: FormFieldRect | null
  prefixRect: FormFieldRect | null
  suffixRect: FormFieldRect | null
  clearRect: FormFieldRect | null
  trailingRect: FormFieldRect | null
}

// Retain the current paint surface and colors while using the field's layout metrics.
export function formFieldPaintContext(context: PaintContext, layout: ResolvedTheme): PaintContext {
  const paint = context.theme
  if (paint === layout || themeMetricSignature(paint) === themeMetricSignature(layout)) return context
  const { fontSize, fontFamily, controlHeight, framePadding, itemSpacing, frameBorderSize, typography, radius } = layout
  return context.withLayoutTheme({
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
  if (state === 'focused' && status !== 'error') return blendColor(statusColor, style.focusedBorder, 0.38)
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
    readonly?: boolean
    status?: FormFieldStatus
    trigger?: boolean
  },
  dl = new DrawList(context),
): FormFieldShellMetrics {
  const s = deriveTextInputStyle(context.theme)
  const state = resolveFormFieldState(opts)
  const finish = !opts.trigger && !opts.disabled ? deriveControlFinish(context.theme) : null
  const invalid = !!finish && opts.status === 'error'
  const borderColor = invalid ? finish.error
    : finish && state === 'normal' && (!opts.status || opts.status === 'default') ? finish.edge
    : resolveFormFieldBorderColor(s, state, opts.status ?? 'default')

  const borderWidth = state === 'focused' ? focusStrokeWidth(context.theme) : Math.max(invalid ? 1.35 : 1, s.borderWidth)
  const treatment = finish ? undefined : surfaceFinish(context.theme, opts.trigger ? 'satin' : 'inset', state === 'disabled')
  const fieldFill = finish ? (invalid ? finish.invalid : opts.readonly ? finish.readonly : finish.field)
    : opts.readonly && state === 'normal' && context.theme.contrastMode !== 'high'
    ? blendColor(resolveBgColor(s.inputBg, 'normal'), s.placeholderText, .06)
    : opts.trigger && treatment && deriveComponentPolicy(context.theme).control === 'satin' && state !== 'focused'
    ? state === 'hovered' ? context.theme.surfaceControlHover : context.theme.surfaceControl
    : resolveBgColor(s.inputBg, state)
  const isLightField = (fieldFill.r * 0.299 + fieldFill.g * 0.587 + fieldFill.b * 0.114) >= 140
  const showInsetTopEdge = !finish && state !== 'focused' && state !== 'disabled' && context.theme.contrastMode !== 'high' && fieldFill.a > 0
  const sheen = showInsetTopEdge ? treatment?.sheen : undefined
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
      hairline: state !== 'focused' && !invalid,
      topHighlightColor: showInsetTopEdge
        ? treatment ? treatment.topHighlightColor : isLightField ? rgba(15, 23, 42, 0.042) : rgba(0, 0, 0, 0.22)
        : undefined,
      sheen: finish?.sheen ?? (sheen && sheen.edgeDepth === undefined
        ? { ...sheen, edgeDepth: context.theme.controlHeight * (fieldHeight > context.theme.controlHeight * 1.5 ? .28 : .5) }
        : sheen),
    },
  )
  if (state === 'focused' && !opts.disabled && context.theme.contrastMode !== 'high') {
    dl.focusHalo(offset.x, offset.y, width, fieldHeight, borderColor, s.borderRadius,
      focusStyle(context.theme).field)
  }

  return {
    borderWidth,
    fieldHeight,
    contentX: offset.x + s.padding,
    contentY: offset.y + s.padding,
    contentWidth: width - s.padding * 2,
    contentHeight: fieldHeight - s.padding * 2,
  }
}

/** Secondary codes never displace the committed label or the editable query. */
export function fieldMetaWidth(width: number, text: string, meta: string, size: number, font: string): number {
  if (!meta) return 0
  const secondary = TextMeasurer.measureWidth(meta, Math.max(11, size - 1), font)
  return secondary + 8 + TextMeasurer.measureWidth(text, size, font) <= width ? secondary + 8 : 0
}

export function fieldInlineGap(style: TextInputStyleTokens): number {
  return Math.max(4, Math.round(style.itemSpacing * 0.75))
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
    prefixIcon?: { size?: number; gap?: number }
    suffixIcon?: { size?: number; gap?: number }
    prefixText?: string
    suffixText?: string
    showClearButton?: boolean
    reserveTrailingWidth?: number
  },
): FormFieldInlineLayout {
  const gap = fieldInlineGap(style)
  const centerY = offset.y + fieldHeight / 2
  const textY = centerY
  const clearSize = Math.min(fieldHeight, Math.max(style.fontSize, fieldHeight - style.padding * 2))
  const innerWidth = Math.max(0, width - 2 * style.padding)
  const trailingWidth = Math.min(innerWidth, Math.max(0, opts?.reserveTrailingWidth ?? 0))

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

  // Reserve the existing clear and trailing actions before optional decorations.
  const iconSize = (size?: number) => Math.min(Math.max(0, fieldHeight - 4),
    size !== undefined && Number.isFinite(size) && size > 0 ? size : style.fontSize)
  const iconGap = (n?: number) => n !== undefined && Number.isFinite(n) ? Math.max(0, n) : gap
  let suffixIconRect: FormFieldRect | null = null
  if (opts?.suffixIcon) {
    const side = iconSize(opts.suffixIcon.size)
    const spacing = iconGap(opts.suffixIcon.gap)
    const required = style.fontSize + (opts.showClearButton ? clearSize + gap : 0) + (opts.reserveLeadingWidth ?? 0)
    if (side > 0 && right - offset.x - style.padding >= side + spacing + required) {
      suffixIconRect = { x: right - side, y: centerY - side / 2, w: side, h: side }
      right -= side + spacing
    }
  }

  let clearRect: FormFieldRect | null = null
  if (opts?.showClearButton && right - offset.x - style.padding >= clearSize + gap + style.fontSize) {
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
    if (suffixWidth + gap + style.fontSize <= right - offset.x - style.padding) suffixRect = {
      x: right - suffixWidth,
      y: textY - style.lineHeight / 2,
      w: suffixWidth,
      h: style.lineHeight,
    }
    if (suffixRect) right = suffixRect.x - gap
  }

  let left = offset.x + style.padding

  let leadingTextRect: FormFieldRect | null = null
  if ((opts?.leadingText || opts?.leadingIcon) && right - left >= style.fontSize + gap) {
    const leadingWidth = Math.min(right - left, opts.leadingIcon
      ? style.fontSize
      : TextMeasurer.measureWidth(opts.leadingText!, style.fontSize, style.fontFamily))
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

  let prefixIconRect: FormFieldRect | null = null
  if (opts?.prefixIcon) {
    const side = iconSize(opts.prefixIcon.size)
    const spacing = iconGap(opts.prefixIcon.gap)
    const reserve = opts.prefixText ? TextMeasurer.measureWidth(opts.prefixText, style.fontSize, style.fontFamily) + gap : 0
    if (side > 0 && right - left >= side + spacing + reserve + style.fontSize) {
      prefixIconRect = { x: left, y: centerY - side / 2, w: side, h: side }
      left += side + spacing
    }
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
    prefixIconRect,
    suffixIconRect,
    prefixRect,
    suffixRect,
    clearRect,
    trailingRect,
  }
}

/** Layout-owned accessory lane shared by the field and its immediate editor. */
export const FIELD_UNIT = Symbol('form-field-unit')
export interface FieldUnit { text: string; width: number }

function unitOf(editor: RenderObject): FieldUnit | undefined {
  return (editor.parent as (RenderObject & { [FIELD_UNIT]?: FieldUnit }) | undefined)?.[FIELD_UNIT]
}

/** Reserve the same area for cursor placement, hit testing and text drawing. */
export function inlineUnitWidth(editor: RenderObject, width: number): number {
  const unit = unitOf(editor)
  return unit ? Math.min(unit.width, Math.max(0, width / 2)) : 0
}

export function paintInlineUnit(context: PaintContext, dl: DrawList, editor: RenderObject,
  offset: Offset, width: number, height: number, disabled: boolean, border: number, stepperWidth?: number): void {
  const unit = unitOf(editor)
  if (!unit) return
  const step = stepperWidth ?? 0
  const w = inlineUnitWidth(editor, width - step)
  if (w <= 3 || height <= 4 || width <= border * 2 || height <= border * 2) return
  const x = offset.x + width - step - w
  const style = deriveTextInputStyle(context.theme)
  const clip = w < unit.width
  const finish = !disabled && deriveControlFinish(context.theme)
  if (finish) {
    // NumberInput already clips its complete trailing rail, including both arrows.
    if (stepperWidth === undefined) dl.pushRoundedClip(offset.x + border, offset.y + border,
      width - 2 * border, height - 2 * border, Math.max(0, style.borderRadius - border))
    dl.fillRectGradient(x, offset.y, w + step, height, finish.railTop, finish.railBottom)
    dl.line(x, offset.y + border, x, offset.y + height - border, finish.seam)
    dl.line(x + 1, offset.y + border, x + 1, offset.y + height - border, finish.highlight)
    if (clip) dl.pushClip(x, offset.y, w, height)
    dl.fillText(unit.text, x + w / 2, offset.y + height / 2, finish.unitInk,
      Math.max(11, style.fontSize - 1), style.fontFamily, 'center', 'middle', context.theme.typography.labelFontWeight)
    if (clip) dl.popClip()
    if (stepperWidth === undefined) dl.popClip()
    return
  }
  if (clip) dl.pushClip(x, offset.y + 2, w - 2, height - 4)
  dl.fillRect(x, offset.y + 2, w - 2, height - 4, context.theme.surfaceControl, Math.max(0, style.borderRadius - 2))
  dl.line(x, offset.y + 2, x, offset.y + height - 2, context.theme.borderSubtle, 1)
  dl.fillText(unit.text, x + (w - 2) / 2, offset.y + height / 2,
    disabled ? style.textDisabled : context.theme.textSecondary, Math.max(11, style.fontSize - 1),
    style.fontFamily, 'center', 'middle')
  if (clip) dl.popClip()
}

/** Small semantic marks on dense rows use ordinary batched primitives on both hosts. */
export function paintFieldStatus(dl: DrawList, status: 'error' | 'warning' | 'success',
  x: number, y: number, size: number, color: Color): void {
  const cx = x + size / 2, cy = y + size / 2
  const stroke = Math.max(1, size * .09)
  dl.strokeCircle(cx, cy, size * .43, color, stroke)
  if (status === 'success') {
    dl.drawCheckmark(x + size * .24, y + size * .24, size * .52, color, stroke)
  } else {
    dl.line(cx, cy - size * .22, cx, cy + size * .04, color, stroke)
    dl.fillCircle(cx, cy + size * .2, stroke * .65, color)
  }
}

export function paintFieldActionIcon(context: PaintContext, rect: FormFieldRect, name: IconName, color: Color,
  state: 'normal' | 'hovered' | 'pressed' | 'disabled' = 'normal', requestedSize?: number): void {
  const style = deriveTextInputStyle(context.theme)
  const size = Math.min(requestedSize ?? style.fontSize, rect.w, rect.h)
  if (size <= 0) return
  if (state === 'hovered' || state === 'pressed') {
    const bg = state === 'pressed' ? context.theme.statePressedOverlay : context.theme.stateHoverOverlay
    const side = Math.min(rect.w, rect.h, size + 6)
    new DrawList(context).fillRect(rect.x + (rect.w - side) / 2, rect.y + (rect.h - side) / 2,
      side, side, bg, Math.min(style.borderRadius, side / 2))
    color = style.text
  }
  if (name === 'lock' && state === 'normal' && deriveComponentPolicy(context.theme).control === 'satin') {
    const dl = new DrawList(context)
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2
    if (deriveControlFinish(context.theme)) {
      dl.strokeRect(cx - size * .18, cy - size * .4, size * .36, size * .56, color, 1, size * .18)
      dl.fillAndStrokeRect(cx - size * .31, cy - size * .05, size * .62, size * .46,
        context.theme.surfaceControl, color, 1, size * .1)
      dl.fillCircle(cx, cy + size * .16, size * .055, color)
      return
    }
    dl.strokeRect(cx - size * .18, cy - size * .4, size * .36, size * .4, color, 1, size * .15)
    dl.strokeRect(cx - size * .3, cy, size * .6, size * .4, color, 1, 1.5)
    return
  }
  paintIconGlyph(context, { name, x: rect.x + (rect.w - size) / 2, y: rect.y + (rect.h - size) / 2, size, color })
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
    clearState?: 'normal' | 'hovered' | 'pressed'
    trailingIcon?: IconName
    trailingIconColor?: Color
    disabled?: boolean
  },
): void {
  const dl = new DrawList(context)
  const style = deriveTextInputStyle(context.theme)
  const color = resolveFormFieldDecorationColor(style, opts?.disabled ?? false)

  if (opts?.leadingIcon && layout.leadingTextRect) {
    paintFieldActionIcon(context, layout.leadingTextRect, opts.leadingIcon, color)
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
      paintFieldActionIcon(context, layout.clearRect, 'close', color, opts.disabled ? 'disabled' : opts.clearState)
    }
  }
  if (opts?.trailingIcon && layout.trailingRect) {
    paintFieldActionIcon(context, layout.trailingRect, opts.trailingIcon, opts.trailingIconColor ?? color)
  }
}

/** Closed field bounds only. Visibility and custom hit targets belong to the caller. */
export function pointInField(field: RenderObject, point: Offset): boolean {
  const offset = field.globalOffset
  return point.x >= offset.x && point.x <= offset.x + field.size.width &&
    point.y >= offset.y && point.y <= offset.y + field.size.height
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

// Focus can precede layout or a density change. Remember the actual transient
// stroke in owner coordinates so blur invalidates the pixels that were painted.
export function fieldCaretBounds(x: number, top: number, height: number, previous?: Rect): Rect {
  x = Math.floor(x - 3)
  top = Math.floor(top)
  height = Math.ceil(height)
  return previous && previous.x === x && previous.y === top && previous.height === height
    ? previous : { x, y: top, width: 8, height }
}
