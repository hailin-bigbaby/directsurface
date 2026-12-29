import type { ThemeTypographyTokens } from './theme'
import type { createFontResolver, FontRole } from '../core/font_chain'

export const DefaultFontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "Helvetica Neue", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'
export const DefaultMonoFontFamily = '"Cascadia Code", ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace'
export const DefaultNumericFontFamily = '"Segoe UI Variable Text", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", ui-monospace, sans-serif'

export type ThemeDensity = 'compact' | 'standard' | 'comfortable'

interface ThemeFonts {
  fontFamily?: string
  monoFontFamily?: string
  numericFontFamily?: string
}

/** Resolve once when authoring a theme. Existing presets keep their original stacks. */
export function resolveThemeFonts(
  resolve: ReturnType<typeof createFontResolver>,
  fonts: ThemeFonts = {},
  report: (role: FontRole, error: unknown) => void = (role, error) => console.warn(role, error),
): Required<ThemeFonts> {
  function family(value: string | undefined, role: FontRole) {
    try { return resolve(value, role).css }
    catch (error) {
      report(role, error)
      return resolve('', role).css
    }
  }
  return {
    fontFamily: family(fonts.fontFamily, 'ui'),
    monoFontFamily: family(fonts.monoFontFamily, 'mono'),
    numericFontFamily: family(fonts.numericFontFamily, 'numeric'),
  }
}

// Standard and comfortable share the same type scale. Keep weight and family
// independent of density so changing spacing cannot replace custom fonts.
const standardType = {
  bodyFontSize: 14, bodyLineHeight: 20,
  titleFontSize: 16, titleLineHeight: 22,
  secondaryFontSize: 13, secondaryLineHeight: 18,
  captionFontSize: 12, captionLineHeight: 16,
}

const densities = {
  compact: {
    controlHeight: 28, dataRowHeight: 29, dataHeaderHeight: 30,
    panelHeaderHeight: 30, toolbarHeight: 34, statusBarHeight: 23,
    contentPadding: 8, windowPadding: 8, framePadding: 5, itemSpacing: 5,
    scrollbarSize: 12, loadingSpinnerSize: 24, loadingTextGap: 8,
    typography: {
      bodyFontSize: 13, bodyLineHeight: 18,
      titleFontSize: 15, titleLineHeight: 21,
      secondaryFontSize: 12, secondaryLineHeight: 17,
      captionFontSize: 11, captionLineHeight: 15,
    },
  },
  standard: {
    controlHeight: 28, dataRowHeight: 30, dataHeaderHeight: 32,
    panelHeaderHeight: 30, toolbarHeight: 36, statusBarHeight: 23,
    contentPadding: 10, windowPadding: 10, framePadding: 6, itemSpacing: 6,
    scrollbarSize: 13, loadingSpinnerSize: 28, loadingTextGap: 10,
    typography: standardType,
  },
  comfortable: {
    controlHeight: 32, dataRowHeight: 34, dataHeaderHeight: 36,
    panelHeaderHeight: 36, toolbarHeight: 40, statusBarHeight: 24,
    contentPadding: 12, windowPadding: 12, framePadding: 8, itemSpacing: 8,
    scrollbarSize: 14, loadingSpinnerSize: 28, loadingTextGap: 10,
    typography: standardType,
  },
} as const

/** The 22 density-dependent fields, suitable for a partial theme definition. */
export function densityOverrides(density: ThemeDensity) {
  const preset = density === 'compact' || density === 'comfortable' ? densities[density] : densities.standard
  return { ...preset, fontSize: preset.typography.bodyFontSize, typography: { ...preset.typography } }
}

/** Complete metrics for standalone presets and generated themes. */
export function themeFoundations(density: ThemeDensity, fonts: ThemeFonts = {}) {
  const metrics = densityOverrides(density)
  const typography: ThemeTypographyTokens = {
    ...metrics.typography,
    bodyFontWeight: 400,
    labelFontWeight: 500,
    titleFontWeight: 600,
    secondaryFontWeight: 400,
    monoFontFamily: fonts.monoFontFamily ?? DefaultMonoFontFamily,
    numericFontFamily: fonts.numericFontFamily ?? DefaultNumericFontFamily,
  }
  return { ...metrics, fontFamily: fonts.fontFamily ?? DefaultFontFamily, typography }
}

export function toolbarPadding(framePadding: number) {
  return Math.max(2, Math.round(framePadding / 2))
}

// Runtime choices inherit typography and spacing from the seed foundations.
// Keep original seed sizes intact for existing applications.
const interfaceMetrics = {
  compact: { controlHeight: 28, dataRowHeight: 30, dataHeaderHeight: 30, panelHeaderHeight: 32, framePadding: 5, itemSpacing: 5 },
  standard: { controlHeight: 32, dataRowHeight: 36, dataHeaderHeight: 36, panelHeaderHeight: 36, framePadding: 7, itemSpacing: 7 },
  comfortable: { controlHeight: 36, dataRowHeight: 40, dataHeaderHeight: 38, panelHeaderHeight: 40, framePadding: 9, itemSpacing: 9 },
} as const

export function interfaceDensityOverrides(density: ThemeDensity) {
  const metrics = interfaceMetrics[density]
  return {
    ...densityOverrides(density),
    ...metrics,
    toolbarHeight: metrics.controlHeight + 2 * toolbarPadding(metrics.framePadding),
  }
}
