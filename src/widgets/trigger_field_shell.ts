import { TextMeasurer } from '../core/text_measurer'
import { deriveComponentPolicy } from '../theme/component_policy'
import { surfacePaintBounds, triggerShadow, paintSurfaceShadow } from './surface_appearance'
import { type ResolvedTheme } from '../theme/theme'
import type { Offset, Rect, RenderObject, Size } from '../core/render_object'
import { DrawList } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import type { PaintContext } from '../rendering/paint_context'
import { deriveDropdownStyle, deriveTextInputStyle } from '../theme/component_styles'
import type { Color } from '../theme/theme'
import type { IconName } from './icon'
import {
  layoutFormFieldInlineContent,
  pointInField,
  pointInFormFieldRect,
  resolveFormFieldTextColor,
  resolveFormFieldPlaceholderColor,
  paintFormFieldInlineDecorations,
  paintFormFieldShell,
  type FormFieldInlineLayout,
  type FormFieldStatus,
} from './form_field_shell'

export function triggerPaintBounds(bounds: Rect, theme: ResolvedTheme): Rect {
  return deriveComponentPolicy(theme).control === 'satin' ? surfacePaintBounds(bounds, triggerShadow.blur, triggerShadow.offsetX, triggerShadow.offsetY) : bounds
}

export interface TriggerFieldShellLayout extends FormFieldInlineLayout {
  fieldHeight: number
}

export function layoutDropdownTrigger(
  theme: ResolvedTheme, offset: Offset, size: Size,
  prefixText: string, suffixText: string, showClearButton: boolean,
): FormFieldInlineLayout {
  return layoutFormFieldInlineContent(deriveTextInputStyle(theme), offset, size.width, size.height, {
    prefixText,
    suffixText,
    showClearButton,
    reserveTrailingWidth: deriveDropdownStyle(theme).fontSize,
  })
}

export function hitPickerClear(field: RenderObject, point: Offset, theme: ResolvedTheme): boolean {
  if (!pointInField(field, point)) return false
  const style = deriveTextInputStyle(theme)
  // The trailing slot and clear button are placed before any icons or affixes are measured.
  const layout = layoutFormFieldInlineContent(style, field.globalOffset, field.size.width, field.size.height, {
    showClearButton: true,
    reserveTrailingWidth: style.fontSize,
  })
  return pointInFormFieldRect(layout.clearRect, point)
}

export function paintTriggerFieldShell(
  context: PaintContext,
  offset: Offset,
  width: number,
  opts: {
    editable?: boolean
    readonly?: boolean
    focused?: boolean
    hovered?: boolean
    disabled?: boolean
    status?: FormFieldStatus
    leadingText?: string
    leadingIcon?: IconName
    prefixText?: string
    suffixText?: string
    showClearButton?: boolean
    reserveTrailingWidth?: number
    trailingIcon?: IconName
    trailingIconColor?: Color
    height: number
  },
): TriggerFieldShellLayout {
  const style = deriveTextInputStyle(context.theme)
  const fieldHeight = opts.height
  if (!opts.editable && deriveComponentPolicy(context.theme).control === 'satin' && !opts.disabled && !opts.focused && width > 4 && fieldHeight > 4) {
    const shadow = context.theme.elevation.cardShadowColor
    paintSurfaceShadow(new DrawList(context), { ...offset, width, height: fieldHeight }, triggerShadow,
      { ...shadow, a: Math.min(0.25, shadow.a * 1.5) }, style.borderRadius)
  }
  const shell = paintFormFieldShell(context, offset, width, fieldHeight, {
    trigger: !opts.editable,
    readonly: opts.readonly,
    focused: opts.focused,
    hovered: opts.hovered,
    disabled: opts.disabled,
    status: opts.status,
  })
  const layout = layoutFormFieldInlineContent(style, offset, width, fieldHeight, opts)
  paintFormFieldInlineDecorations(context, layout, opts)
  return {
    ...layout,
    fieldHeight: shell.fieldHeight,
  }
}

export function paintTriggerValue(context: PaintContext, offset: Offset, options: {
  width: number
  height: number
  icon: IconName
  text: string
  compactText?: string
  placeholder: string
  isFocused: boolean
  hovered: boolean
  disabled: boolean
  readonly: boolean
  status: FormFieldStatus
  prefixText?: string
  suffixText?: string
  showClearButton: boolean
  expanded: boolean
}): void {
  const dl = new DrawList(context)
  const style = deriveTextInputStyle(context.theme)
  const readonlyVisual = options.readonly && !options.disabled
  const shell = paintTriggerFieldShell(context, offset, options.width, {
    editable: true,
    readonly: readonlyVisual,
    height: options.height,
    focused: readonlyVisual ? false : options.isFocused,
    hovered: readonlyVisual ? false : options.hovered,
    disabled: options.disabled,
    status: options.status,
    leadingIcon: options.icon,
    prefixText: options.prefixText,
    suffixText: options.suffixText,
    showClearButton: options.showClearButton,
    reserveTrailingWidth: style.fontSize,
    trailingIcon: options.expanded ? 'chevron-up' : 'chevron-down',
    trailingIconColor: options.disabled || readonlyVisual ? style.textDisabled : style.text,
  })
  if (shell.valueRect.w > 0) {
    const text = options.compactText && TextMeasurer.measureWidth(options.text, style.fontSize, style.fontFamily) > shell.valueRect.w
      ? options.compactText : options.text
    paintSingleLineText(dl, {
      text: text || options.placeholder,
      x: shell.valueRect.x,
      y: offset.y + shell.fieldHeight / 2,
      maxWidth: shell.valueRect.w,
      color: text
        ? resolveFormFieldTextColor(style, options.disabled)
        : resolveFormFieldPlaceholderColor(style, options.disabled),
      fontSize: style.fontSize,
      fontFamily: style.fontFamily,
    })
  }
}
