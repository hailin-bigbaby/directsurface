import {
  compileTheme,
  deriveConcentricRadius,
  freezeTheme,
  rgba,
  type Color,
  type ResolvedTheme,
  type ThemeContrastMode,
  type ThemeDefinition,
  type ThemeRadiusTokens,
} from './theme'
import { mixColorOklab, oklch, srgbToOklch, withAlpha } from './oklch'
import { compositeColor, contrastRatio } from './color_contrast'
import { themeFoundations, type ThemeDensity } from './theme_foundations'

export type { ThemeDensity } from './theme_foundations'
export {
  DefaultFontFamily as SeedDefaultFontFamily,
  DefaultMonoFontFamily as SeedDefaultMonoFontFamily,
  DefaultNumericFontFamily as SeedDefaultNumericFontFamily,
} from './theme_foundations'

export type ThemeMode = 'light' | 'dark'
export type ThemeNeutralTone = 'slate' | 'porcelain' | 'warm-stone'
export type ThemeRadiusScale = 'sharp' | 'standard' | 'soft'

export interface ThemeSeedOptions {
  readonly mode?: ThemeMode
  readonly neutralTone?: ThemeNeutralTone
  /** Primary brand/accent hue in OKLCH degrees [0, 360). Default: 248 (Ocean Blue). */
  readonly accentHue?: number
  /** Primary accent chroma in [0.04, 0.24]. */
  readonly accentChroma?: number
  readonly density?: ThemeDensity
  readonly radiusScale?: ThemeRadiusScale
  readonly contrastMode?: ThemeContrastMode
  readonly fontFamily?: string
  readonly monoFontFamily?: string
  readonly numericFontFamily?: string
  readonly overrides?: ThemeDefinition
}

/**
 * Adjusts `color`'s OKLCH lightness toward `targetDirection` ('darker' or 'lighter')
 * until `contrastRatio(foreground, background)` reaches `minRatio`.
 */
function ensureContrastOklch(
  color: Color,
  against: Color,
  minRatio: number,
  direction: 'darker' | 'lighter',
): Color {
  if (contrastRatio(color, against) >= minRatio) return color
  const lch = srgbToOklch(color)
  let low = direction === 'darker' ? 0 : lch.l
  let high = direction === 'darker' ? lch.l : 1
  let best = direction === 'darker' ? rgba(0, 0, 0, color.a) : rgba(255, 255, 255, color.a)
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) * 0.5
    const candidate = oklch(mid, lch.c, lch.h, color.a)
    if (contrastRatio(candidate, against) >= minRatio) {
      best = candidate
      if (direction === 'darker') low = mid
      else high = mid
    } else {
      if (direction === 'darker') high = mid
      else low = mid
    }
  }
  return best
}

function resolveBestOnAccent(bg: Color): Color {
  const white = rgba(255, 255, 255)
  const ink = rgba(15, 23, 42)
  if (contrastRatio(white, bg) >= 4.6) return white
  if (contrastRatio(ink, bg) >= 4.6) return ink
  return contrastRatio(white, bg) >= contrastRatio(ink, bg) ? white : rgba(0, 0, 0)
}

function resolveNeutralSpec(tone: ThemeNeutralTone): { hue: number, chroma: number, ink: Color } {
  switch (tone) {
    case 'porcelain':
      return { hue: 260, chroma: 0.0035, ink: rgba(24, 24, 28) }
    case 'warm-stone':
      return { hue: 76, chroma: 0.006, ink: rgba(28, 25, 23) }
    case 'slate':
    default:
      return { hue: 250, chroma: 0.011, ink: rgba(15, 23, 42) }
  }
}

function resolveRadiusPreset(scale: ThemeRadiusScale): {
  frameRounding: number
  windowRounding: number
  scrollbarRounding: number
  radius: ThemeRadiusTokens
} {
  switch (scale) {
    case 'sharp':
      return {
        frameRounding: 4,
        windowRounding: 6,
        scrollbarRounding: 6,
        radius: { xs: 2, sm: 3, md: 4, lg: 7, xl: 8, pill: 999 },
      }
    case 'soft':
      return {
        frameRounding: 8,
        windowRounding: 12,
        scrollbarRounding: 9,
        radius: { xs: 4, sm: 5, md: 8, lg: 9, xl: 14, pill: 999 },
      }
    case 'standard':
    default:
      return {
        frameRounding: 6,
        windowRounding: 10,
        scrollbarRounding: 8,
        radius: deriveConcentricRadius(6, 10),
      }
  }
}

/**
 * Generates a complete `ResolvedTheme` with contrast-adjusted base colors
 * from a compact design-system seed.
 */
export function createSeedTheme(options: ThemeSeedOptions = {}): ResolvedTheme {
  const mode = options.mode ?? 'light'
  const neutralTone = options.neutralTone ?? 'slate'
  const accentHue = options.accentHue ?? 248
  const density = options.density ?? 'standard'
  const radiusScale = options.radiusScale ?? 'standard'
  const contrastMode = options.contrastMode ?? 'normal'
  const highContrast = contrastMode === 'high'

  const neutral = resolveNeutralSpec(neutralTone)
  const radiusPreset = resolveRadiusPreset(radiusScale)
  const foundations = themeFoundations(density, options)

  if (mode === 'light') {
    const cN = neutral.chroma
    const hN = neutral.hue
    const cA = options.accentChroma ?? 0.145
    const white = rgba(255, 255, 255)

    // 4-tier tonal architecture: recessed canvas & input well, crisp white sheets & tactile buttons
    const surfaceCanvas = oklch(0.963, cN, hN)
    const surfaceContent = white
    const surfacePanel = white
    const surfacePopup = white
    const surfaceDataBody = white
    const surfaceDataHeader = oklch(0.968, cN * 1.05, hN)
    const surfaceNav = oklch(0.964, cN * 1.15, hN)
    const surfaceWindowTitle = oklch(0.966, cN, hN)
    const surfaceWindowTitleActive = oklch(0.935, Math.max(cN * 1.8, 0.022), accentHue)

    const surfaceControl = white
    const surfaceControlHover = oklch(0.982, cN * 0.75, hN)
    const surfaceControlActive = oklch(0.958, cN * 1.05, hN)
    const fieldBg = highContrast ? white : oklch(0.981, cN * 0.85, hN)

    // Coherent slate-tinted text hierarchy
    const textPrimary = ensureContrastOklch(oklch(0.23, cN * 1.6, hN), surfacePanel, 12, 'darker')
    const textSecondary = ensureContrastOklch(
      oklch(highContrast ? 0.36 : 0.44, cN * 1.6, hN),
      surfacePanel,
      highContrast ? 7 : 5.2,
      'darker',
    )
    const textPlaceholder = ensureContrastOklch(
      oklch(highContrast ? 0.44 : 0.54, cN * 1.3, hN),
      fieldBg,
      highContrast ? 5.5 : 4.6,
      'darker',
    )
    const textDisabled = ensureContrastOklch(
      oklch(0.58, cN * 1.1, hN),
      surfaceDataHeader,
      highContrast ? 4.5 : 3.25,
      'darker',
    )

    // Primary accent family with automatic white-text contrast guarantee
    let accentBase = oklch(0.51, cA, accentHue)
    let accentHover = oklch(0.55, cA * 1.02, accentHue)
    let accentActive = oklch(0.45, cA * 0.98, accentHue)
    const textOnAccent = resolveBestOnAccent(accentBase)
    if (textOnAccent.r > 200) {
      accentBase = ensureContrastOklch(accentBase, textOnAccent, 4.65, 'darker')
      accentHover = ensureContrastOklch(accentHover, textOnAccent, 4.6, 'darker')
      accentActive = ensureContrastOklch(accentActive, textOnAccent, 5.2, 'darker')
    } else {
      accentBase = ensureContrastOklch(accentBase, textOnAccent, 4.65, 'lighter')
      accentHover = ensureContrastOklch(accentHover, textOnAccent, 4.6, 'lighter')
      accentActive = ensureContrastOklch(accentActive, textOnAccent, 4.6, 'lighter')
    }

    const textAccent = ensureContrastOklch(oklch(0.49, cA, accentHue), surfacePanel, 4.65, 'darker')
    const focusBorder = ensureContrastOklch(oklch(0.51, cA, accentHue), surfaceControl, 3.3, 'darker')

    // Low-glare semantic statuses (emerald / amber / crimson)
    const accentSuccess = ensureContrastOklch(oklch(0.52, 0.125, 156), white, 4.55, 'darker')
    const accentSuccessHover = ensureContrastOklch(oklch(0.56, 0.13, 156), white, 3.8, 'darker')
    const accentWarning = ensureContrastOklch(oklch(0.55, 0.135, 64), white, 4.55, 'darker')
    const accentWarningHover = ensureContrastOklch(oklch(0.59, 0.14, 64), white, 3.8, 'darker')
    const accentDanger = ensureContrastOklch(oklch(0.51, 0.175, 25), white, 4.65, 'darker')
    const accentDangerHover = ensureContrastOklch(oklch(0.55, 0.18, 25), white, 4.55, 'darker')
    const accentDangerActive = ensureContrastOklch(oklch(0.45, 0.165, 25), white, 5.4, 'darker')

    const statusSuccessBg = oklch(0.968, 0.024, 156)
    const statusSuccessBorder = oklch(0.84, 0.065, 156)
    const statusWarningBg = oklch(0.972, 0.026, 74)
    const statusWarningBorder = oklch(0.85, 0.075, 70)
    const statusDangerBg = oklch(0.968, 0.022, 24)
    const statusDangerBorder = oklch(0.84, 0.068, 24)

    // Selection surfaces & contrast-verified textOnSelection
    const selectionMuted = oklch(0.962, Math.min(0.022, cA * 0.2), accentHue)
    const selectionBg = oklch(0.924, Math.min(0.042, cA * 0.34), accentHue)
    const selectionStrong = oklch(0.878, Math.min(0.068, cA * 0.52), accentHue)
    const textOnSelection = ensureContrastOklch(textPrimary, selectionStrong, 4.8, 'darker')

    // Translucent tinted borders in normal mode; crisp high-contrast borders in high mode
    const ink = neutral.ink
    const borderControl = highContrast
      ? ensureContrastOklch(oklch(0.48, cN * 1.5, hN), surfaceControl, 3.3, 'darker')
      : withAlpha(ink, 0.21)
    const borderControlHover = highContrast
      ? ensureContrastOklch(oklch(0.36, cA * 0.6, accentHue), surfaceControl, 4.5, 'darker')
      : withAlpha(mixColorOklab(ink, accentBase, 0.28), 0.36)

    const baseTheme: ResolvedTheme = freezeTheme({
      ...foundations,
      contrastMode,
      surfaceCanvas,
      surfaceContent,
      surfaceWindowTitle,
      surfaceWindowTitleActive,
      surfacePanel,
      surfacePopup,
      surfaceControl,
      surfaceControlHover,
      surfaceControlActive,
      surfaceNav,
      surfaceDataHeader,
      surfaceDataBody,

      windowRounding: radiusPreset.windowRounding,
      windowBorderSize: 1,
      frameRounding: radiusPreset.frameRounding,
      frameBorderSize: 1,

      textPrimary,
      textSecondary,
      textPlaceholder,
      textDisabled,
      textAccent,
      textOnAccent,
      textOnDanger: white,
      textOnSelection,

      borderWindow: highContrast ? ensureContrastOklch(oklch(0.42, cN, hN), surfaceContent, 3.5, 'darker') : withAlpha(ink, 0.15),
      borderPanel: highContrast ? ensureContrastOklch(oklch(0.5, cN, hN), surfacePanel, 3.1, 'darker') : withAlpha(ink, 0.095),
      borderControl,
      borderControlHover,
      borderSubtle: highContrast ? withAlpha(ink, 0.24) : withAlpha(ink, 0.065),
      borderData: highContrast ? withAlpha(ink, 0.32) : withAlpha(ink, 0.095),
      borderDataStrong: highContrast ? withAlpha(ink, 0.46) : withAlpha(ink, 0.17),
      focusBorder,

      accentPrimary: accentBase,
      accentPrimaryHover: accentHover,
      accentPrimaryActive: accentActive,
      accentSuccess,
      accentSuccessHover,
      accentWarning,
      accentWarningHover,
      accentDanger,
      accentDangerHover,
      accentDangerActive,

      statusSuccessBg,
      statusSuccessBorder,
      statusWarningBg,
      statusWarningBorder,
      statusDangerBg,
      statusDangerBorder,

      stateHoverOverlay: withAlpha(accentBase, 0.065),
      statePressedOverlay: withAlpha(accentBase, 0.115),
      selectionMuted,
      selectionBg,
      selectionStrong,

      fieldBg,
      fieldFocusBorder: focusBorder,
      fieldSelectionBg: withAlpha(accentBase, 0.2),

      scrollbarBg: withAlpha(ink, 0.035),
      scrollbarGrab: oklch(0.76, cN * 1.1, hN),
      scrollbarGrabHovered: oklch(0.64, cN * 1.3, hN),
      scrollbarGrabActive: oklch(0.52, cN * 1.5, hN),
      scrollbarRounding: radiusPreset.scrollbarRounding,

      loadingMaskBg: rgba(255, 255, 255, 0.72),
      loadingSpinnerColor: accentBase,
      loadingSpinnerTrackColor: withAlpha(ink, 0.13),
      loadingTextColor: textSecondary,
      loadingSpinnerLineWidth: 3,

      radius: radiusPreset.radius,
      motion: { fastDuration: 110, normalDuration: 170, slowDuration: 240 },
      elevation: {
        modalScrim: withAlpha(ink, 0.38),
        drawerScrim: withAlpha(ink, 0.26),
        popupShadowColor: withAlpha(ink, 0.14),
        popupShadowBlur: 20,
        popupShadowOffsetX: 0,
        popupShadowOffsetY: 8,
        windowShadowColor: withAlpha(ink, 0.22),
        windowShadowBlur: 32,
        windowShadowOffsetX: 0,
        windowShadowOffsetY: 12,
        cardShadowColor: withAlpha(ink, 0.06),
        cardShadowBlur: 6,
        cardShadowOffsetX: 0,
        cardShadowOffsetY: 2,
        cardHighlightColor: rgba(255, 255, 255, 0.5),
      },
      editor: {
        selectionBg: withAlpha(oklch(0.86, Math.min(0.075, cA * 0.55), accentHue), 0.92),
        selectionText: textPrimary,
        searchMatchBg: rgba(253, 230, 138, 0.68),
        searchActiveMatchBg: rgba(251, 191, 36, 0.76),
        searchActiveMatchBorder: accentWarning,
      },
      chart: {
        series: [
          accentBase,
          accentSuccess,
          oklch(0.56, 0.13, 196),
          accentWarning,
          oklch(0.53, 0.14, 286),
          accentDanger,
          oklch(0.58, 0.115, 225),
          oklch(0.6, 0.13, 45),
        ],
        negative: accentDanger,
        timelineOther: oklch(0.55, cN * 1.8, hN),
      },
      syntax: {
        string: accentSuccess,
        number: accentWarning,
        boolean: textAccent,
        function: oklch(0.49, 0.16, 288),
        type: oklch(0.5, 0.11, 192),
        meta: textSecondary,
      },
    })

    return options.overrides ? compileTheme(baseTheme, options.overrides) : baseTheme
  }

  // Dark mode: 5-tier Obsidian tonal architecture (lightness rises strictly with Z-elevation)
  const cN = Math.max(neutral.chroma * 1.15, 0.006)
  const hN = neutral.hue
  const cA = options.accentChroma ?? 0.14
  const white = rgba(255, 255, 255)

  const surfaceCanvas = oklch(0.185, cN, hN)
  const fieldBg = highContrast ? oklch(0.16, cN, hN) : oklch(0.196, cN * 1.05, hN)
  const surfaceDataBody = oklch(0.208, cN, hN)
  const surfaceContent = oklch(0.214, cN, hN)
  const surfaceWindowTitle = oklch(0.214, cN, hN)
  const surfaceWindowTitleActive = oklch(0.245, Math.max(cN * 2.1, 0.032), accentHue)
  const surfaceNav = oklch(0.224, cN * 1.1, hN)
  const surfacePanel = oklch(0.236, cN, hN)
  const surfaceDataHeader = oklch(0.256, cN * 1.15, hN)
  const surfacePopup = oklch(0.262, cN * 1.1, hN)
  const surfaceControl = oklch(0.272, cN * 1.1, hN)
  const surfaceControlHover = oklch(0.304, cN * 1.15, hN)
  const surfaceControlActive = oklch(0.336, cN * 1.2, hN)

  const textPrimary = oklch(0.94, cN * 0.45, hN)
  const textSecondary = ensureContrastOklch(
    oklch(highContrast ? 0.84 : 0.77, cN * 0.8, hN),
    surfacePanel,
    highContrast ? 7 : 5.2,
    'lighter',
  )
  const textPlaceholder = ensureContrastOklch(
    oklch(highContrast ? 0.74 : 0.65, cN * 0.85, hN),
    fieldBg,
    highContrast ? 5.5 : 4.6,
    'lighter',
  )
  const textDisabled = ensureContrastOklch(
    oklch(0.6, cN * 0.75, hN),
    surfaceDataHeader,
    3.25,
    'lighter',
  )

  let accentBase = oklch(0.53, cA, accentHue)
  let accentHover = oklch(0.57, cA * 1.03, accentHue)
  let accentActive = oklch(0.47, cA * 0.96, accentHue)
  const textOnAccent = resolveBestOnAccent(accentBase)
  if (textOnAccent.r > 200) {
    accentBase = ensureContrastOklch(accentBase, textOnAccent, 4.65, 'darker')
    accentHover = ensureContrastOklch(accentHover, textOnAccent, 4.55, 'darker')
    accentActive = ensureContrastOklch(accentActive, textOnAccent, 5.2, 'darker')
  } else {
    accentBase = ensureContrastOklch(accentBase, textOnAccent, 4.65, 'lighter')
    accentHover = ensureContrastOklch(accentHover, textOnAccent, 4.6, 'lighter')
    accentActive = ensureContrastOklch(accentActive, textOnAccent, 4.6, 'lighter')
  }

  const textAccent = ensureContrastOklch(oklch(0.72, cA * 0.92, accentHue), surfacePanel, 4.8, 'lighter')
  const focusBorder = ensureContrastOklch(oklch(0.7, cA * 0.95, accentHue), surfaceControl, 3.6, 'lighter')

  const accentSuccess = oklch(0.74, 0.135, 156)
  const accentSuccessHover = oklch(0.78, 0.14, 156)
  const accentWarning = oklch(0.78, 0.14, 72)
  const accentWarningHover = oklch(0.82, 0.14, 72)
  const accentDanger = ensureContrastOklch(oklch(0.52, 0.175, 25), white, 4.6, 'darker')
  const accentDangerHover = ensureContrastOklch(oklch(0.56, 0.18, 25), white, 4.55, 'darker')
  const accentDangerActive = ensureContrastOklch(oklch(0.46, 0.165, 25), white, 5.3, 'darker')

  const selectionMuted = oklch(0.295, Math.min(0.048, cA * 0.36), accentHue)
  const selectionBg = oklch(0.335, Math.min(0.068, cA * 0.5), accentHue)
  const selectionStrong = withAlpha(oklch(0.56, cA, accentHue), 0.32)
  const compositedStrong = compositeColor(selectionStrong, surfacePanel)
  const textOnSelection = ensureContrastOklch(
    ensureContrastOklch(textPrimary, selectionBg, 4.8, 'lighter'),
    compositedStrong,
    4.8,
    'lighter',
  )

  const borderTint = oklch(0.92, cN * 0.6, hN)
  const borderControl = highContrast
    ? ensureContrastOklch(oklch(0.72, cN, hN), surfaceControl, 3.3, 'lighter')
    : withAlpha(borderTint, 0.15)
  const borderControlHover = highContrast
    ? ensureContrastOklch(oklch(0.82, cA * 0.5, accentHue), surfaceControl, 4.5, 'lighter')
    : withAlpha(borderTint, 0.27)

  const baseTheme: ResolvedTheme = freezeTheme({
    ...foundations,
    contrastMode,
    surfaceCanvas,
    surfaceContent,
    surfaceWindowTitle,
    surfaceWindowTitleActive,
    surfacePanel,
    surfacePopup,
    surfaceControl,
    surfaceControlHover,
    surfaceControlActive,
    surfaceNav,
    surfaceDataHeader,
    surfaceDataBody,

    windowRounding: radiusPreset.windowRounding,
    windowBorderSize: 1,
    frameRounding: radiusPreset.frameRounding,
    frameBorderSize: 1,

    textPrimary,
    textSecondary,
    textPlaceholder,
    textDisabled,
    textAccent,
    textOnAccent,
    textOnDanger: white,
    textOnSelection,

    borderWindow: highContrast ? withAlpha(white, 0.72) : withAlpha(borderTint, 0.14),
    borderPanel: highContrast ? withAlpha(white, 0.55) : withAlpha(borderTint, 0.095),
    borderControl,
    borderControlHover,
    borderSubtle: highContrast ? withAlpha(white, 0.32) : withAlpha(borderTint, 0.065),
    borderData: highContrast ? withAlpha(white, 0.38) : withAlpha(borderTint, 0.09),
    borderDataStrong: highContrast ? withAlpha(white, 0.55) : withAlpha(borderTint, 0.16),
    focusBorder,

    accentPrimary: accentBase,
    accentPrimaryHover: accentHover,
    accentPrimaryActive: accentActive,
    accentSuccess,
    accentSuccessHover,
    accentWarning,
    accentWarningHover,
    accentDanger,
    accentDangerHover,
    accentDangerActive,

    statusSuccessBg: withAlpha(accentSuccess, 0.14),
    statusSuccessBorder: withAlpha(accentSuccess, 0.42),
    statusWarningBg: withAlpha(accentWarning, 0.15),
    statusWarningBorder: withAlpha(accentWarning, 0.45),
    statusDangerBg: withAlpha(oklch(0.68, 0.17, 25), 0.16),
    statusDangerBorder: withAlpha(oklch(0.68, 0.17, 25), 0.48),

    stateHoverOverlay: rgba(255, 255, 255, 0.05),
    statePressedOverlay: rgba(255, 255, 255, 0.09),
    selectionMuted,
    selectionBg,
    selectionStrong,

    fieldBg,
    fieldFocusBorder: focusBorder,
    fieldSelectionBg: withAlpha(focusBorder, 0.3),

    scrollbarBg: rgba(0, 0, 0, 0.22),
    scrollbarGrab: oklch(0.44, cN, hN),
    scrollbarGrabHovered: oklch(0.54, cN, hN),
    scrollbarGrabActive: oklch(0.64, cN, hN),
    scrollbarRounding: radiusPreset.scrollbarRounding,

    loadingMaskBg: withAlpha(surfaceCanvas, 0.62),
    loadingSpinnerColor: focusBorder,
    loadingSpinnerTrackColor: withAlpha(borderTint, 0.16),
    loadingTextColor: textSecondary,
    loadingSpinnerLineWidth: 3,

    radius: radiusPreset.radius,
    motion: { fastDuration: 110, normalDuration: 170, slowDuration: 240 },
    elevation: {
      modalScrim: rgba(0, 0, 0, 0.58),
      drawerScrim: rgba(0, 0, 0, 0.46),
      popupShadowColor: rgba(0, 0, 0, 0.4),
      popupShadowBlur: 22,
      popupShadowOffsetX: 0,
      popupShadowOffsetY: 9,
      windowShadowColor: rgba(0, 0, 0, 0.54),
      windowShadowBlur: 34,
      windowShadowOffsetX: 0,
      windowShadowOffsetY: 14,
      cardShadowColor: rgba(0, 0, 0, 0.24),
      cardShadowBlur: 8,
      cardShadowOffsetX: 0,
      cardShadowOffsetY: 3,
      cardHighlightColor: rgba(255, 255, 255, 0.1),
    },
    editor: {
      selectionBg: withAlpha(oklch(0.42, cA * 0.85, accentHue), 0.84),
      selectionText: rgba(255, 255, 255, 0.96),
      searchMatchBg: rgba(245, 158, 11, 0.38),
      searchActiveMatchBg: rgba(245, 158, 11, 0.66),
      searchActiveMatchBorder: rgba(255, 214, 102, 0.95),
    },
    chart: {
      series: [
        focusBorder,
        accentSuccess,
        accentWarning,
        oklch(0.66, 0.17, 25),
        oklch(0.72, 0.13, 196),
        oklch(0.71, 0.145, 288),
        oklch(0.75, 0.115, 225),
        oklch(0.74, 0.14, 46),
      ],
      negative: oklch(0.66, 0.17, 25),
      timelineOther: withAlpha(oklch(0.68, cN * 1.4, hN), 0.78),
    },
    syntax: {
      string: accentSuccess,
      number: accentWarning,
      boolean: focusBorder,
      function: oklch(0.74, 0.14, 288),
      type: oklch(0.74, 0.11, 192),
      meta: oklch(0.68, cN * 1.4, hN),
    },
  })

  return options.overrides ? compileTheme(baseTheme, options.overrides) : baseTheme
}
