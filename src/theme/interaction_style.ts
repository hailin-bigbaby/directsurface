import { lerpColor, rgba, type Color, type ResolvedTheme } from './theme'
import { compositeColor, contrastRatio } from './color_contrast'
import { memoizeThemeRecipe } from './recipe_cache'

// ---- Interaction State ----

export type InteractionState =
  | 'normal'
  | 'hovered'
  | 'pressed'
  | 'focused'
  | 'selected'
  | 'disabled'

export interface InteractionStateFlags {
  hovered?: boolean
  pressed?: boolean
  focused?: boolean
  selected?: boolean
  disabled?: boolean
}

export type InteractionStateInput = InteractionState | Readonly<InteractionStateFlags>

export interface InteractionBgTokens {
  normalBg: Color
  hoveredBg?: Color
  pressedBg?: Color
  focusedBg?: Color
  selectedBg?: Color
  selectedHoveredBg?: Color
  selectedPressedBg?: Color
  selectedFocusedBg?: Color
  disabledBg?: Color
}

export interface InteractionTextTokens {
  text: Color
  hoveredText?: Color
  pressedText?: Color
  focusedText?: Color
  selectedText?: Color
  selectedHoveredText?: Color
  selectedPressedText?: Color
  selectedFocusedText?: Color
  disabledText?: Color
}

export function perceivedLuminance(color: Color): number {
  return color.r * 0.299 + color.g * 0.587 + color.b * 0.114
}

export function resolveContrastText(
  theme: ResolvedTheme,
  background: Color,
  preferred: Color = theme.textOnAccent,
  backdrop: Color = theme.surfacePanel,
): Color {
  if (contrastRatio(preferred, background, backdrop) >= 4.5) return preferred
  if (contrastRatio(theme.textPrimary, background, backdrop) >= 4.5) return theme.textPrimary
  const candidates = [preferred, rgba(255, 255, 255), rgba(0, 0, 0)]
  return candidates.reduce((best, candidate) =>
    contrastRatio(candidate, background, backdrop) > contrastRatio(best, background, backdrop)
      ? candidate
      : best)
}

export function ensureContrastColor(
  preferred: Color,
  background: Color,
  minimum: number,
  backdrop: Color = rgba(255, 255, 255),
): Color {
  const opaqueBackground = background.a < 1 ? compositeColor(background, backdrop) : background
  const opaquePreferred = preferred.a < 1 ? compositeColor(preferred, opaqueBackground) : preferred
  if (contrastRatio(opaquePreferred, opaqueBackground, backdrop) >= minimum) return opaquePreferred

  const dark = rgba(0, 0, 0)
  const light = rgba(255, 255, 255)
  const fallback = contrastRatio(dark, opaqueBackground, backdrop) >= contrastRatio(light, opaqueBackground, backdrop)
    ? dark
    : light
  let lower = 0
  let upper = 1
  let result = fallback
  for (let i = 0; i < 12; i++) {
    const amount = (lower + upper) / 2
    const candidate = lerpColor(opaquePreferred, fallback, amount)
    if (contrastRatio(candidate, opaqueBackground, backdrop) >= minimum) {
      result = candidate
      upper = amount
    } else {
      lower = amount
    }
  }
  return result
}

// Resolve text independently of solid button fills. Keep error text red on dark panels.
export const deriveSemanticTextStyle = memoizeThemeRecipe(theme => {
  const minimum = 4.5
  const onPanel = (color: Color) => contrastRatio(color, theme.surfacePanel) >= minimum
    ? color : ensureContrastColor(color, theme.surfacePanel, minimum)
  return {
    accent: onPanel(theme.textAccent),
    danger: ensureContrastColor(onPanel(theme.accentDanger), statusBarBackground(theme), minimum, theme.surfacePanel),
    warning: onPanel(theme.accentWarning),
    success: onPanel(theme.accentSuccess),
    auxiliary: onPanel(theme.textSecondary),
  }
})

export function accentTextOn(theme: ResolvedTheme, background: Color): Color {
  return ensureContrastColor(theme.textAccent, background, 4.5, theme.surfacePanel)
}

export function resolveSelectionText(
  theme: ResolvedTheme,
  background: Color = theme.selectionBg,
): Color {
  return resolveContrastText(theme, background, theme.textOnSelection)
}

export function chromeStripSurface(theme: ResolvedTheme): Color {
  if (perceivedLuminance(theme.surfaceNav) >= 140) return theme.surfaceNav
  return lerpColor(theme.surfaceNav, theme.surfaceDataHeader, 0.68)
}

export function statusBarBackground(theme: ResolvedTheme): Color {
  const stripBase = chromeStripSurface(theme)
  const backgroundBottom = perceivedLuminance(theme.surfaceNav) < 140
    ? lerpColor(stripBase, theme.surfacePanel, 0.14)
    : lerpColor(theme.surfaceNav, theme.surfacePanel, 0.18)
  return backgroundBottom
}
