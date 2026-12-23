import { DrawList } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import type { Offset } from '../core/render_object'
import type { PaintContext } from '../rendering/paint_context'
import { deriveTextInputStyle } from '../theme/component_styles'
import type { Color } from '../theme/theme'
import type { IconName } from './icon'
import {
  layoutFormFieldInlineContent,
  resolveFormFieldTextColor,
  resolveFormFieldPlaceholderColor,
  paintFormFieldInlineDecorations,
  paintFormFieldShell,
  type FormFieldInlineLayout,
  type FormFieldStatus,
} from './form_field_shell'

export interface TriggerFieldShellLayout extends FormFieldInlineLayout {
  fieldHeight: number
}

export function paintTriggerFieldShell(
  context: PaintContext,
  offset: Offset,
  width: number,
  opts: {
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
  const shell = paintFormFieldShell(context, offset, width, fieldHeight, {
    focused: opts.focused,
    hovered: opts.hovered,
    disabled: opts.disabled,
    status: opts.status,
  })
  const layout = layoutFormFieldInlineContent(style, offset, width, fieldHeight, {
    leadingText: opts.leadingText,
    leadingIcon: opts.leadingIcon,
    prefixText: opts.prefixText,
    suffixText: opts.suffixText,
    showClearButton: opts.showClearButton,
    reserveTrailingWidth: opts.reserveTrailingWidth,
  })
  paintFormFieldInlineDecorations(context, layout, {
    leadingText: opts.leadingText,
    leadingIcon: opts.leadingIcon,
    prefixText: opts.prefixText,
    suffixText: opts.suffixText,
    showClearButton: opts.showClearButton,
    trailingIcon: opts.trailingIcon,
    trailingIconColor: opts.trailingIconColor,
    disabled: opts.disabled,
  })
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
  const text = options.text
  if (shell.valueRect.w > 0) {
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
