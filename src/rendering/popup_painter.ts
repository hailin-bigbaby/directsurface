import { paintFocusOutline } from './focus_ring'
import { deriveComponentPolicy } from '../theme/component_policy'
import { accentFinish, popupSheen, surfaceFinish } from './surface_material'
import type { PaintContext } from './paint_context'
import { DrawList } from './draw_list'
import { derivePopupStyle, resolveContrastText, resolveBgColor, type InteractionBgTokens, type PopupStyleTokens } from '../theme/component_styles'
import { lerpColor, type Color, type ResolvedTheme } from '../theme/theme'

// In-canvas hints must stay within the chart's existing paint bounds.
export function drawInlineHint(
  dl: DrawList, theme: ResolvedTheme, x: number, y: number, width: number, height: number,
  fallback: Color, border: Color, radius: number,
): void {
  if (deriveComponentPolicy(theme).panel === 'flat') {
    dl.fillRect(x, y, width, height, fallback, radius)
    dl.strokeRect(x, y, width, height, border, 1, radius)
    return
  }
  drawPopupPanel(dl, x, y, width, height, {
    ...derivePopupStyle(theme),
    borderRadius: theme.frameRounding,
    bgColor: hintBackground(theme),
  }, false)
}

export function hintBackground(theme: ResolvedTheme): Color {
  return deriveComponentPolicy(theme).panel === 'elevated' ? { ...theme.surfacePopup, a: theme.surfacePopup.a * 0.97 } : theme.surfacePopup
}

/** Pass the painted panel through to embedded views, including translucent panels. */
export function paintPopupContent(context: PaintContext, style: PopupStyleTokens,
  x: number, y: number, w: number, h: number, paint: () => void): void {
  const dl = new DrawList(context)
  const radius = style.borderRadius > 0 ? Math.max(2, style.borderRadius - 2) : 0
  const sheen = style.material === 'elevated' || surfaceFinish(context.theme, 'elevated')?.sheen
  try {
    dl.pushRoundedClip(x, y, w, h, radius)
    context.withSurface({ background: style.bgColor, kind: sheen ? 'composed' : 'solid' }, paint)
  } finally {
    dl.restorePendingSaves()
  }
}

export function drawPopupPanel(
  dl: DrawList,
  x: number,
  y: number,
  w: number,
  h: number,
  style: PopupStyleTokens,
  shadow = true,
): void {
  if (w <= 0 || h <= 0) return
  if (typeof dl.fillAndStrokeRect === 'function') {
    const panel = style.bgColor
    const reflection = style.material === 'elevated' ? popupSheen : dl.theme && surfaceFinish(dl.theme, 'elevated')?.sheen
    dl.fillAndStrokeRect(x, y, w, h, panel, style.borderColor, 1, style.borderRadius, {
      hairline: true,
      topHighlightColor: style.topHighlightColor,
      sheen: reflection ? {
        ...reflection,
        topColor: { ...reflection.topColor, a: reflection.topColor.a * panel.a },
        bottomColor: { ...reflection.bottomColor, a: reflection.bottomColor.a * panel.a },
      } : undefined,
    })
  } else {
    dl.fillRect(x, y, w, h, style.bgColor, style.borderRadius)
    dl.strokeRect(x, y, w, h, style.borderColor, 1, style.borderRadius)
  }
  if (!shadow) return
  // The exterior clip protects the panel. destination-over would hide the
  // entire shadow when another popup or an opaque surface is already present.
  dl.outerShadow(
    x,
    y,
    w,
    h,
    style.shadowBlur,
    style.shadowColor,
    style.borderRadius,
    style.shadowOffsetX,
    style.shadowOffsetY,
  )
}

export function drawPopupResizeGrip(
  dl: DrawList,
  x: number,
  y: number,
  w: number,
  h: number,
  color: Color,
): void {
  const right = x + w - 4
  const bottom = y + h - 4
  dl.line(right - 7, bottom, right, bottom - 7, color, 1)
  dl.line(right - 3, bottom, right, bottom - 3, color, 1)
}

export interface PickerFooterButtonSpec<TKey extends string = string> {
  key: TKey
  label: string
  role?: 'primary' | 'cancel' | 'secondary'
  enabled?: boolean
  /** Optional hit-test bounds for trailing action groups. */
  slot?: { x: number; w: number; y: number; h: number }
  pressed?: boolean
  focused?: boolean
}

export function pickerFooterLayout(width: number, padding: number, count: number) {
  const inset = Math.max(0, Math.min(padding, width / 2))
  const buttonWidth = count > 0 ? Math.max(0, width - inset * 2) / count : 0
  return { inset, buttonWidth }
}

export function paintPickerFooterButtons<TKey extends string>(
  dl: DrawList,
  theme: ResolvedTheme,
  rect: { x: number; y: number; width: number; height: number },
  options: {
    padding: number
    separator: Color
    footerButtonBg: InteractionBgTokens
    borderRadius: number
    fontSize: number
    fontFamily: string
    text: Color
    textDisabled: Color
    hoveredKey: TKey | null
    buttons: ReadonlyArray<PickerFooterButtonSpec<TKey>>
  },
): void {
  const { x, y, width, height } = rect
  const { buttons } = options
  const { inset: padding, buttonWidth: slotWidth } = pickerFooterLayout(width, options.padding, buttons.length)
  if (slotWidth <= 0 || height <= 0) return
  dl.line(x + padding, y, x + width - padding, y, options.separator, 1)
  const btnPadY = Math.min(Math.max(3, Math.round(padding * 0.55)), Math.floor(height * 0.18))
  const btnY = y + btnPadY
  const btnH = Math.max(0, height - btnPadY * 2)
  const btnRadius = options.borderRadius > 0 ? Math.min(options.borderRadius, Math.floor(btnH / 2)) : 0
  const action = deriveComponentPolicy(theme).pickerFooter
  const emphasizePrimary = action !== 'text'

  for (let index = 0; index < buttons.length; index++) {
    const button = buttons[index]!
    const buttonWidth = button.slot?.w ?? slotWidth
    const buttonX = button.slot?.x ?? x + padding + index * slotWidth
    if (buttonWidth <= 0) continue
    const enabled = button.enabled !== false
    const role = button.role ?? (button.key === 'ok' ? 'primary' : button.key === 'cancel' ? 'cancel' : 'secondary')
    const pressed = enabled && button.pressed
    const isHovered = enabled && (options.hoveredKey === button.key || pressed)

    const primary = role === 'primary' && enabled && buttonWidth >= 36 && btnH >= options.fontSize &&
      emphasizePrimary
    const soft = primary && action === 'soft'
    let background = isHovered ? resolveBgColor(options.footerButtonBg, pressed ? 'pressed' : 'hovered') : theme.surfacePopup
    if (soft) {
      const w = Math.min(buttonWidth - 6, Math.max(46, options.fontSize * (button.label.length + 1.5)))
      const h = Math.min(btnH, Math.max(26, Math.min(28, theme.controlHeight - 2)))
      background = lerpColor(theme.surfacePopup, theme.accentPrimary, pressed ? 0.26 : isHovered ? 0.18 : 0.12)
      dl.fillRect(buttonX + (buttonWidth - w) / 2, y + (height - h) / 2, w, h, background, Math.min(6, btnRadius, h / 2))
    } else if (primary) {
      const bg = pressed ? theme.accentPrimaryActive : isHovered ? theme.accentPrimaryHover : theme.accentPrimary
      const pillW = Math.min(buttonWidth, Math.max(36, Math.min(buttonWidth - 8, 76)))
      const pillX = buttonX + (buttonWidth - pillW) / 2
      dl.fillAndStrokeRect(
        pillX,
        btnY,
        pillW,
        btnH,
        bg,
        undefined,
        0,
        btnRadius,
        accentFinish,
      )
    } else if (isHovered) {
      dl.fillRect(
        buttonX + 3,
        btnY,
        Math.max(0, buttonWidth - 6),
        btnH,
        background,
        btnRadius,
      )
    }

    if (enabled && button.focused && buttonWidth > 4 && btnH > 4) {
      paintFocusOutline(dl, theme, buttonX + 1, (button.slot?.y ?? btnY) + 1, buttonWidth - 2,
        Math.max(0, (button.slot?.h ?? btnH) - 2), theme.focusBorder, btnRadius)
    }
    const textColor = !enabled ? options.textDisabled
      : soft ? resolveContrastText(theme, background, lerpColor(theme.textAccent, theme.textPrimary, 0.22), theme.surfacePopup)
      : primary ? theme.textOnAccent
      : role === 'primary' ? resolveContrastText(theme, background, theme.textAccent)
      : role === 'cancel' && emphasizePrimary ? theme.textSecondary : options.text
    const clipLabel = buttonWidth < button.label.length * options.fontSize + 4 || height < options.fontSize
    if (clipLabel) dl.pushClip(buttonX, y, buttonWidth, height)
    dl.fillText(
      button.label,
      buttonX + buttonWidth / 2,
      y + height / 2,
      textColor,
      options.fontSize,
      options.fontFamily,
      'center',
      'middle',
      primary && !soft ? 600 : emphasizePrimary ? 500 : undefined,
    )
    if (clipLabel) dl.popClip()
  }
}
